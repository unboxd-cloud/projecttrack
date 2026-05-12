const express = require('express');
const router = express.Router();

// GET /api/tasks
router.get('/', async (req, res) => {
  try {
    const { projectId } = req.query;
    res.json({ tasks: [], projectId });
  } catch (error) {
    res.status(500).json({ error: error.message });
  }
});

// POST /api/tasks
router.post('/', async (req, res) => {
  try {
    const { title, projectId, assignee, status, priority } = req.body;
    res.json({ id: Date.now(), title, projectId, assignee, status, priority });
  } catch (error) {
    res.status(500).json({ error: error.message });
  }
});

// PUT /api/tasks/:id
router.put('/:id', async (req, res) => {
  try {
    const { id } = req.params;
    const { title, status, priority, assignee } = req.body;
    res.json({ id, title, status, priority, assignee });
  } catch (error) {
    res.status(500).json({ error: error.message });
  }
});

// DELETE /api/tasks/:id
router.delete('/:id', async (req, res) => {
  try {
    const { id } = req.params;
    res.json({ id, deleted: true });
  } catch (error) {
    res.status(500).json({ error: error.message });
  }
});

module.exports = router;