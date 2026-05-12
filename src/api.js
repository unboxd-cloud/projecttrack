const express = require('express');
const { Pool } = require('pg');
const redis = require('redis');
const jwt = require('jsonwebtoken');
const bcrypt = require('bcrypt');
const cors = require('cors');

const app = express();
const PORT = process.env.PORT || 3000;

// Middleware
app.use(cors());
app.use(express.json());

// Database connection
const pool = new Pool({
  connectionString: process.env.DATABASE_URL || 'postgresql://user:pass@localhost:5432/projecttrack'
});

// Redis client
const redisClient = redis.createClient({
  url: process.env.REDIS_URL || 'redis://localhost:6379'
});

// Auth Middleware
const authenticate = async (req, res, next) => {
  const token = req.headers.authorization?.split(' ')[1];
  if (!token) return res.status(401).json({ error: 'Unauthorized' });
  
  try {
    const decoded = jwt.verify(token, process.env.JWT_SECRET || 'secret');
    req.user = decoded;
    next();
  } catch (error) {
    res.status(401).json({ error: 'Invalid token' });
  }
};

// ============ PROJECTS ============
app.get('/api/v1/projects', authenticate, async (req, res) => {
  try {
    const { tenantId } = req.user;
    const cacheKey = `projects:${tenantId}`;
    
    // Check cache
    const cached = await redisClient.get(cacheKey);
    if (cached) return res.json(JSON.parse(cached));
    
    const result = await pool.query(
      'SELECT * FROM projects WHERE tenant_id = $1 ORDER BY created_at DESC',
      [tenantId]
    );
    
    await redisClient.setEx(cacheKey, 300, JSON.stringify(result.rows));
    res.json(result.rows);
  } catch (error) {
    res.status(500).json({ error: error.message });
  }
});

app.post('/api/v1/projects', authenticate, async (req, res) => {
  try {
    const { name, description } = req.body;
    const { tenantId } = req.user;
    
    const result = await pool.query(
      'INSERT INTO projects (name, description, tenant_id) VALUES ($1, $2, $3) RETURNING *',
      [name, description, tenantId]
    );
    
    // Invalidate cache
    await redisClient.del(`projects:${tenantId}`);
    
    res.status(201).json(result.rows[0]);
  } catch (error) {
    res.status(500).json({ error: error.message });
  }
});

app.get('/api/v1/projects/:id', authenticate, async (req, res) => {
  try {
    const { id } = req.params;
    const { tenantId } = req.user;
    
    const result = await pool.query(
      'SELECT * FROM projects WHERE id = $1 AND tenant_id = $2',
      [id, tenantId]
    );
    
    if (result.rows.length === 0) {
      return res.status(404).json({ error: 'Project not found' });
    }
    
    res.json(result.rows[0]);
  } catch (error) {
    res.status(500).json({ error: error.message });
  }
});

app.put('/api/v1/projects/:id', authenticate, async (req, res) => {
  try {
    const { id } = req.params;
    const { name, description, status } = req.body;
    const { tenantId } = req.user;
    
    const result = await pool.query(
      'UPDATE projects SET name = $1, description = $2, status = $3, updated_at = NOW() WHERE id = $4 AND tenant_id = $5 RETURNING *',
      [name, description, status, id, tenantId]
    );
    
    // Invalidate cache
    await redisClient.del(`projects:${tenantId}`);
    
    res.json(result.rows[0]);
  } catch (error) {
    res.status(500).json({ error: error.message });
  }
});

app.delete('/api/v1/projects/:id', authenticate, async (req, res) => {
  try {
    const { id } = req.params;
    const { tenantId } = req.user;
    
    await pool.query('DELETE FROM projects WHERE id = $1 AND tenant_id = $2', [id, tenantId]);
    
    // Invalidate cache
    await redisClient.del(`projects:${tenantId}`);
    
    res.json({ deleted: true });
  } catch (error) {
    res.status(500).json({ error: error.message });
  }
});

// ============ TASKS ============
app.get('/api/v1/projects/:projectId/tasks', authenticate, async (req, res) => {
  try {
    const { projectId } = req.params;
    
    const result = await pool.query(
      'SELECT * FROM tasks WHERE project_id = $1 ORDER BY created_at DESC',
      [projectId]
    );
    
    res.json(result.rows);
  } catch (error) {
    res.status(500).json({ error: error.message });
  }
});

app.post('/api/v1/projects/:projectId/tasks', authenticate, async (req, res) => {
  try {
    const { projectId } = req.params;
    const { title, description, assignee, priority, status, dueDate } = req.body;
    const { userId } = req.user;
    
    const result = await pool.query(
      `INSERT INTO tasks (title, description, project_id, assignee, priority, status, due_date, created_by) 
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8) RETURNING *`,
      [title, description, projectId, assignee, priority || 'todo', dueDate, userId]
    );
    
    res.status(201).json(result.rows[0]);
  } catch (error) {
    res.status(500).json({ error: error.message });
  }
});

app.patch('/api/v1/tasks/:id', authenticate, async (req, res) => {
  try {
    const { id } = req.params;
    const { title, status, priority, assignee, dueDate } = req.body;
    
    const updates = [];
    const values = [];
    let paramCount = 1;
    
    if (title) { updates.push(`title = $${paramCount++}`); values.push(title); }
    if (status) { updates.push(`status = $${paramCount++}`); values.push(status); }
    if (priority) { updates.push(`priority = $${paramCount++}`); values.push(priority); }
    if (assignee) { updates.push(`assignee = $${paramCount++}`); values.push(assignee); }
    if (dueDate) { updates.push(`due_date = $${paramCount++}`); values.push(dueDate); }
    
    values.push(id);
    
    const result = await pool.query(
      `UPDATE tasks SET ${updates.join(', ')}, updated_at = NOW() WHERE id = $${paramCount} RETURNING *`,
      values
    );
    
    res.json(result.rows[0]);
  } catch (error) {
    res.status(500).json({ error: error.message });
  }
});

// ============ USERS ============
app.post('/api/v1/auth/register', async (req, res) => {
  try {
    const { email, password, name, tenantName } = req.body;
    
    // Hash password
    const hashedPassword = await bcrypt.hash(password, 10);
    
    // Create tenant
    const tenantResult = await pool.query(
      'INSERT INTO tenants (name) VALUES ($1) RETURNING id',
      [tenantName]
    );
    const tenantId = tenantResult.rows[0].id;
    
    // Create user
    const userResult = await pool.query(
      `INSERT INTO users (email, password, name, tenant_id, role) 
       VALUES ($1, $2, $3, $4, 'owner') RETURNING id, email, name, tenant_id, role`,
      [email, hashedPassword, name, tenantId]
    );
    
    res.status(201).json(userResult.rows[0]);
  } catch (error) {
    res.status(500).json({ error: error.message });
  }
});

app.post('/api/v1/auth/login', async (req, res) => {
  try {
    const { email, password } = req.body;
    
    const result = await pool.query('SELECT * FROM users WHERE email = $1', [email]);
    if (result.rows.length === 0) {
      return res.status(401).json({ error: 'Invalid credentials' });
    }
    
    const user = result.rows[0];
    const valid = await bcrypt.compare(password, user.password);
    if (!valid) {
      return res.status(401).json({ error: 'Invalid credentials' });
    }
    
    const token = jwt.sign(
      { userId: user.id, email: user.email, tenantId: user.tenant_id, role: user.role },
      process.env.JWT_SECRET || 'secret',
      { expiresIn: '7d' }
    );
    
    res.json({ token, user: { id: user.id, email: user.email, name: user.name, role: user.role } });
  } catch (error) {
    res.status(500).json({ error: error.message });
  }
});

// ============ HEALTH ============
app.get('/health', (req, res) => {
  res.json({ status: 'ok', service: 'projecttrack-api', timestamp: new Date().toISOString() });
});

// Error handler
app.use((err, req, res, next) => {
  console.error(err.stack);
  res.status(500).json({ error: 'Internal server error' });
});

// Start server
if (require.main === module) {
  app.listen(PORT, () => {
    console.log(`ProjectTrack API running on port ${PORT}`);
  });
}

module.exports = app;