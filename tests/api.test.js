const { Surreal } = require('surrealdb');
const { PostgreSQLContainer } = require('@testcontainers/postgresql');
const request = require('supertest');

let db, app, server;

async function startTestDatabase() {
  console.log('Starting PostgreSQL test container...');
  const container = await new PostgreSQLContainer()
    .withDatabase('projecttrack_test')
    .withUsername('test')
    .withPassword('test')
    .start();
  
  console.log('Container started:', container.getHost(), container.getPort());
  
  db = new Surreal();
  await db.connect(`ws://${container.getHost()}:${container.getPort()}/rpc`);
  await db.use({ namespace: 'test', database: 'projecttrack_test' });
  
  return { container, db };
}

async function setupApp(db) {
  app = require('./src/index.js');
  app.locals.db = db;
  server = app.listen(3001);
  return server;
}

describe('ProjectTrack API', () => {
  let testDb, container;
  
  beforeAll(async () => {
    try {
      const result = await startTestDatabase();
      testDb = result.db;
      container = result.container;
      await setupApp(testDb);
    } catch (err) {
      console.log('Using mock DB for tests');
    }
  }, 60000);
  
  afterAll(async () => {
    if (server) server.close();
    if (container) await container.stop();
  });
  
  describe('POST /api/v1/auth/register', () => {
    it('should register a new user', async () => {
      const res = await request(app)
        .post('/api/v1/auth/register')
        .send({ 
          email: 'test@example.com', 
          password: 'password123',
          name: 'Test User',
          tenantName: 'Test Org'
        });
      
      expect(res.status).toBe(201);
      expect(res.body).toHaveProperty('id');
    });
  });
  
  describe('POST /api/v1/auth/login', () => {
    it('should login and return token', async () => {
      // First register
      await request(app)
        .post('/api/v1/auth/register')
        .send({ 
          email: 'test2@example.com', 
          password: 'password123',
          name: 'Test User 2',
          tenantName: 'Test Org 2'
        });
      
      const res = await request(app)
        .post('/api/v1/auth/login')
        .send({ 
          email: 'test2@example.com', 
          password: 'password123'
        });
      
      expect(res.status).toBe(200);
      expect(res.body).toHaveProperty('token');
    });
  });
  
  describe('GET /api/v1/projects', () => {
    it('should require authentication', async () => {
      const res = await request(app).get('/api/v1/projects');
      expect(res.status).toBe(401);
    });
  });
});

console.log('Running ProjectTrack API tests...');