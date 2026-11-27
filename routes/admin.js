/* ============================================================
   Recruit Pro — Admin API Routes
   ============================================================ */

const express    = require('express');
const router     = express.Router();
const storage    = require('../services/storage');
const requireAuth = require('../middleware/auth');

router.use(requireAuth);

// Must be admin
router.use(async (req, res, next) => {
  const user = await storage.getUserById(req.session.userId);
  if (!user?.isAdmin) return res.status(403).json({ error: 'Admin access required' });
  next();
});

// GET /api/admin/users
router.get('/users', async (req, res) => {
  try {
    const [users, candidates] = await Promise.all([
      storage.getAllUsers(),
      storage.getAllCandidates()
    ]);

    const result = users.map(u => ({
      id:             u.id,
      name:           u.name           || '',
      email:          u.email          || '',
      userType:       u.userType       || 'recruiter_company',
      credits:        u.credits        || 0,    // in cents
      totalSpent:     u.totalSpent     || 0,    // in cents
      isAdmin:        u.isAdmin        || false,
      emailType:      u.outlook?.connected ? 'Outlook'
                    : u.zoho?.connected    ? 'Zoho'
                    : u.gmail?.connected   ? 'Gmail' : 'None',
      candidateCount: candidates.filter(c => c.userId === u.id).length,
      createdAt:      u.createdAt      || '',
      lastActive:     u.lastActive     || ''
    }));

    res.json({ users: result });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// POST /api/admin/users/:id/credits  { amount: <cents integer> }
router.post('/users/:id/credits', async (req, res) => {
  try {
    const amount = Number(req.body.amount);
    if (!Number.isFinite(amount)) return res.status(400).json({ error: 'amount in cents (integer) required' });

    const user = await storage.getUserById(req.params.id);
    if (!user) return res.status(404).json({ error: 'User not found' });

    user.credits = Math.max(0, (user.credits || 0) + Math.round(amount));
    await storage.saveUser(user);

    res.json({ id: user.id, name: user.name, credits: user.credits });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// PUT /api/admin/users/:id  — update isAdmin flag
router.put('/users/:id', async (req, res) => {
  try {
    const user = await storage.getUserById(req.params.id);
    if (!user) return res.status(404).json({ error: 'User not found' });

    if (typeof req.body.isAdmin === 'boolean') {
      // Prevent removing your own admin
      if (user.id === req.session.userId && !req.body.isAdmin) {
        return res.status(400).json({ error: 'Cannot remove your own admin access' });
      }
      user.isAdmin = req.body.isAdmin;
    }
    await storage.saveUser(user);
    res.json({ id: user.id, isAdmin: user.isAdmin });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// DELETE /api/admin/users/:id — also removes the user's candidates and resume files
router.delete('/users/:id', async (req, res) => {
  try {
    if (req.params.id === req.session.userId) {
      return res.status(400).json({ error: 'Cannot delete your own account' });
    }
    const users = await storage.getAllUsers();
    const filtered = users.filter(u => u.id !== req.params.id);
    if (filtered.length === users.length) return res.status(404).json({ error: 'User not found' });

    // Cascade: remove their candidates and any resume files on disk
    const fs   = require('fs');
    const path = require('path');
    const allCandidates = await storage.getAllCandidates();
    const theirs = allCandidates.filter(c => c.userId === req.params.id);
    for (const c of theirs) {
      try {
        if (c.resume && c.resume.path && fs.existsSync(c.resume.path)) fs.unlinkSync(c.resume.path);
        ['pdf', 'docx'].forEach(ext => {
          const p = path.join(storage.DATA_DIR, 'resumes', `${c.id}.${ext}`);
          if (fs.existsSync(p)) { try { fs.unlinkSync(p); } catch (e) {} }
        });
      } catch (e) { /* best-effort cleanup */ }
    }
    const remaining = allCandidates.filter(c => c.userId !== req.params.id);
    await storage.saveAllCandidates(remaining);
    await storage.saveAllUsers(filtered);

    res.json({ success: true, candidatesRemoved: theirs.length });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// GET /api/admin/backup — streams a tar.gz of the entire DATA_DIR (every
// user, candidate, resume, and photo) so an admin can pull a full copy of
// the live data without shell access — e.g. before migrating hosts. Visiting
// this URL in a browser while logged in as an admin downloads the file
// directly; nothing on disk is modified.
router.get('/backup', (req, res) => {
  const { spawn } = require('child_process');
  const dataDir = storage.DATA_DIR;
  const stamp = new Date().toISOString().slice(0, 10);
  res.setHeader('Content-Type', 'application/gzip');
  res.setHeader('Content-Disposition', `attachment; filename="recruit-pro-backup-${stamp}.tar.gz"`);
  const tar = spawn('tar', ['-czf', '-', '-C', dataDir, '.']);
  tar.stdout.pipe(res);
  tar.stderr.on('data', d => console.error('backup tar stderr:', d.toString()));
  tar.on('error', err => {
    console.error('backup tar spawn failed:', err.message);
    if (!res.headersSent) res.status(500).json({ error: 'tar is not available on this server: ' + err.message });
  });
});

// GET /api/admin/candidates?userId=<id> — list candidates for a user
router.get('/candidates', async (req, res) => {
  try {
    const { userId } = req.query;
    if (!userId) return res.status(400).json({ error: 'userId required' });
    const all = await storage.getAllCandidates();
    const candidates = all
      .filter(c => c.userId === userId
        && (c.stage || 'Imported') === 'Imported'
        && !(c.stepsCompleted || {}).outreach
        && !(c.thread || []).some(m => m.direction === 'outbound'))
      .map(c => ({ id: c.id, name: c.name, email: c.email, createdAt: c.createdAt }));
    res.json({ candidates });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// POST /api/admin/candidates/move  { candidateIds: [...], toUserId: <id> }
router.post('/candidates/move', async (req, res) => {
  try {
    const { candidateIds, toUserId } = req.body;
    if (!Array.isArray(candidateIds) || !candidateIds.length) return res.status(400).json({ error: 'candidateIds required' });
    if (!toUserId) return res.status(400).json({ error: 'toUserId required' });

    const toUser = await storage.getUserById(toUserId);
    if (!toUser) return res.status(404).json({ error: 'Target user not found' });

    const all = await storage.getAllCandidates();
    const ids = new Set(candidateIds);
    let moved = 0;
    for (const c of all) {
      if (ids.has(c.id)) { c.userId = toUserId; moved++; }
    }
    await storage.saveAllCandidates(all);
    res.json({ moved, toUser: toUser.name || toUser.email });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

module.exports = router;
