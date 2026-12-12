const bcrypt = require('bcryptjs');
const jwt    = require('jsonwebtoken');
const crypto = require('crypto');
const pool   = require('../config/db');
const { sendEmail, emailErrorMessage } = require('../utils/email');
const { notify } = require('../utils/notify');
const { isApprovedRider } = require('../utils/riders');
const { imageUrlSql, resolveImageUrls } = require('../routes/images');


const ACCESS_TTL = '15m';
const REFRESH_TTL = '7d';
const REFRESH_MS  = 7 * 24 * 60 * 60 * 1000;

function signAccess(user) {
  return jwt.sign(
    { id: user.id, email: user.email, role: user.role, name: user.name },
    process.env.JWT_SECRET,
    { expiresIn: ACCESS_TTL }
  );
}
function signRefresh(user) {
  return jwt.sign({ id: user.id, jti: require('crypto').randomUUID() }, process.env.JWT_REFRESH_SECRET, { expiresIn: REFRESH_TTL });
}

async function register(req, res) {
  const { name, email, password, phone, role } = req.body;
  const allowed  = ['customer', 'rider', 'restaurant_owner'];
  const userRole = allowed.includes(role) ? role : 'customer';

  const { rows: existing } = await pool.query('SELECT id FROM users WHERE email = $1', [email]);
  if (existing.length) return res.status(409).json({ error: 'Email already registered' });

  const hash = await bcrypt.hash(password, 12);
  const { rows } = await pool.query(
    'INSERT INTO users (name, email, password_hash, phone, role) VALUES ($1,$2,$3,$4,$5) RETURNING id, name, email, role',
    [name, email, hash, phone || null, userRole]
  );
  const user = rows[0];

  const accessToken  = signAccess(user);
  const refreshToken = signRefresh(user);
  await pool.query(
    'INSERT INTO refresh_tokens (user_id, token, expires_at) VALUES ($1,$2,$3)',
    [user.id, refreshToken, new Date(Date.now() + REFRESH_MS)]
  );

  res.status(201).json({ accessToken, refreshToken, user });
}

async function login(req, res) {
  const { email, password } = req.body;
  const { rows } = await pool.query(
    `SELECT id, name, email, password_hash, role, is_active, ${imageUrlSql('users', 'users', 'avatar_url')} AS avatar_url FROM users WHERE email = $1`,
    [email]
  );
  const row = rows[0] && resolveImageUrls(req, rows[0], ['avatar_url']);
  if (!row) return res.status(401).json({ error: 'Invalid credentials' });
  if (!row.is_active) return res.status(403).json({ error: 'Account suspended' });

  const ok = await bcrypt.compare(password, row.password_hash);
  if (!ok) return res.status(401).json({ error: 'Invalid credentials' });

  // Check extra capabilities (restaurant / rider) — use allSettled so a missing table won't crash login
  const [rResult, rpResult] = await Promise.allSettled([
    pool.query('SELECT id FROM restaurants WHERE owner_id = $1 LIMIT 1', [row.id]),
    isApprovedRider(row.id),
  ]);
  const rRows  = rResult.status  === 'fulfilled' ? rResult.value.rows  : [];
  const approvedRider = rpResult.status === 'fulfilled' && rpResult.value === true;

  const user = {
    id: row.id, name: row.name, email: row.email, role: row.role, avatarUrl: row.avatar_url,
    has_restaurant: rRows.length > 0,
    // true only for riders an admin approved (see utils/riders.js)
    has_rider_profile: approvedRider,
  };
  const accessToken  = signAccess(user);
  const refreshToken = signRefresh(user);
  await pool.query(
    'INSERT INTO refresh_tokens (user_id, token, expires_at) VALUES ($1,$2,$3)',
    [user.id, refreshToken, new Date(Date.now() + REFRESH_MS)]
  );

  res.json({ accessToken, refreshToken, user });
}

async function refresh(req, res) {
  const { refreshToken } = req.body;
  if (!refreshToken) return res.status(400).json({ error: 'Refresh token required' });

  let payload;
  try {
    payload = jwt.verify(refreshToken, process.env.JWT_REFRESH_SECRET);
  } catch {
    return res.status(401).json({ error: 'Invalid refresh token' });
  }

  const { rows: tokenRows } = await pool.query(
    'SELECT id FROM refresh_tokens WHERE token = $1 AND expires_at > NOW()',
    [refreshToken]
  );
  if (!tokenRows.length) return res.status(401).json({ error: 'Refresh token revoked or expired' });

  const { rows: users } = await pool.query(
    'SELECT id, name, email, role, is_active FROM users WHERE id = $1', [payload.id]
  );
  const user = users[0];
  if (!user) return res.status(401).json({ error: 'User not found' });
  if (!user.is_active) return res.status(403).json({ error: 'Account suspended' });

  const newAccess = signAccess(user);
  res.json({ accessToken: newAccess });
}

async function logout(req, res) {
  const { refreshToken } = req.body;
  if (refreshToken) {
    await pool.query('DELETE FROM refresh_tokens WHERE token = $1', [refreshToken]);
  }
  res.json({ message: 'Logged out' });
}

async function me(req, res) {
  const { rows } = await pool.query(
    `SELECT id, name, email, phone, role, ${imageUrlSql('users', 'users', 'avatar_url')} AS avatar_url, is_active, created_at FROM users WHERE id = $1`,
    [req.user.id]
  );
  if (!rows.length) return res.status(404).json({ error: 'User not found' });
  resolveImageUrls(req, rows[0], ['avatar_url']);
  const [rResult, rpResult] = await Promise.allSettled([
    pool.query('SELECT id FROM restaurants WHERE owner_id = $1 LIMIT 1', [req.user.id]),
    isApprovedRider(req.user.id),
  ]);
  const rRows2  = rResult.status  === 'fulfilled' ? rResult.value.rows  : [];
  const u = rows[0];
  res.json({ ...u, has_restaurant: rRows2.length > 0, has_rider_profile: rpResult.status === 'fulfilled' && rpResult.value === true });
}

const OTP_TTL_MS   = 10 * 60 * 1000; // 10 minutes to enter the code
const RESET_TTL_MS = 15 * 60 * 1000; // 15 minutes to submit the new password after verifying
const MAX_ATTEMPTS = 5;

async function forgotPassword(req, res) {
  const email = String(req.body.email || '').trim().toLowerCase();
  if (!email) return res.status(400).json({ error: 'Email is required' });

  const { rows } = await pool.query('SELECT id, name FROM users WHERE LOWER(email) = $1', [email]);
  // Always return success to prevent email enumeration
  if (!rows.length) return res.json({ message: 'If that email exists, a code was sent.' });

  const user = rows[0];
  const otp  = crypto.randomInt(100000, 1000000).toString();
  const expires = new Date(Date.now() + OTP_TTL_MS);

  // Invalidate any codes still pending for this user before issuing a new one
  await pool.query(
    'DELETE FROM password_reset_tokens WHERE user_id = $1 AND used = false',
    [user.id]
  );
  await pool.query(
    'INSERT INTO password_reset_tokens (user_id, otp_code, expires_at) VALUES ($1, $2, $3)',
    [user.id, otp, expires]
  );

  try {
    await sendEmail({
      to: email,
      subject: 'Your KinakanGo password reset code',
      html: `
        <div style="font-family:sans-serif;max-width:480px;margin:0 auto;padding:24px">
          <h2 style="color:#1a1a1a">Reset your password</h2>
          <p>Hi ${user.name},</p>
          <p>Your password reset code is:</p>
          <p style="font-size:32px;font-weight:bold;letter-spacing:6px;color:#e8540a;margin:16px 0">${otp}</p>
          <p>This code expires in <strong>10 minutes</strong>.</p>
          <p style="color:#666;font-size:13px">If you didn't request this, you can safely ignore this email.</p>
        </div>
      `,
    });
  } catch (err) {
    console.error('password reset email failed:', err.message);
    await pool.query('DELETE FROM password_reset_tokens WHERE user_id = $1 AND used = false', [user.id]);
    return res.status(503).json({ error: emailErrorMessage(err, 'your reset code'), code: err.code || 'EMAIL_SEND_FAILED' });
  }

  res.json({ message: 'If that email exists, a code was sent.' });
}

async function verifyResetOtp(req, res) {
  const { email, otp } = req.body;
  if (!email || !otp) return res.status(400).json({ error: 'Email and code are required' });

  const { rows: users } = await pool.query('SELECT id FROM users WHERE LOWER(email) = LOWER($1)', [String(email).trim()]);
  if (!users.length) return res.status(400).json({ error: 'Invalid or expired code' });
  const userId = users[0].id;

  const { rows } = await pool.query(
    `SELECT * FROM password_reset_tokens
     WHERE user_id = $1 AND verified = false AND used = false AND expires_at > NOW()
     ORDER BY created_at DESC LIMIT 1`,
    [userId]
  );
  if (!rows.length) return res.status(400).json({ error: 'Invalid or expired code' });

  const row = rows[0];
  if (row.attempts >= MAX_ATTEMPTS) {
    return res.status(400).json({ error: 'Too many attempts. Please request a new code.' });
  }

  if (row.otp_code !== otp) {
    await pool.query('UPDATE password_reset_tokens SET attempts = attempts + 1 WHERE id = $1', [row.id]);
    const left = MAX_ATTEMPTS - (row.attempts + 1);
    return res.status(400).json({ error: `Incorrect code. ${left} attempt${left === 1 ? '' : 's'} left.` });
  }

  const resetToken = crypto.randomBytes(32).toString('hex');
  const expires = new Date(Date.now() + RESET_TTL_MS);
  await pool.query(
    'UPDATE password_reset_tokens SET verified = true, token = $1, expires_at = $2 WHERE id = $3',
    [resetToken, expires, row.id]
  );

  res.json({ resetToken });
}

// Logged-in password change: requires the current password. Signs out every
// other session but keeps the caller's refresh token valid.
async function changePassword(req, res) {
  const { currentPassword, newPassword, refreshToken } = req.body;
  if (!currentPassword || !newPassword) return res.status(400).json({ error: 'Current and new password are required' });
  if (newPassword.length < 8) return res.status(400).json({ error: 'Password must be at least 8 characters' });

  const { rows } = await pool.query('SELECT password_hash FROM users WHERE id = $1', [req.user.id]);
  if (!rows.length) return res.status(404).json({ error: 'User not found' });
  const ok = await bcrypt.compare(currentPassword, rows[0].password_hash);
  if (!ok) return res.status(400).json({ error: 'Current password is incorrect' });

  const hash = await bcrypt.hash(newPassword, 12);
  await pool.query('UPDATE users SET password_hash = $1 WHERE id = $2', [hash, req.user.id]);
  await pool.query(
    'DELETE FROM refresh_tokens WHERE user_id = $1 AND token IS DISTINCT FROM $2',
    [req.user.id, refreshToken || null]
  );
  await notify(req.user.id, {
    audience: 'customer', type: 'warning', link: '/settings',
    title: 'Your password was changed', message: "If this wasn't you, reset your password right away.",
  });
  res.json({ message: 'Password changed' });
}

async function resetPassword(req, res) {
  const { token, password } = req.body;
  if (!token || !password) return res.status(400).json({ error: 'Token and password are required' });
  if (password.length < 8) return res.status(400).json({ error: 'Password must be at least 8 characters' });

  const { rows } = await pool.query(
    'SELECT * FROM password_reset_tokens WHERE token = $1 AND verified = true AND used = false AND expires_at > NOW()',
    [token]
  );
  if (!rows.length) return res.status(400).json({ error: 'Reset session is invalid or has expired' });

  const resetRow = rows[0];
  const hash = await bcrypt.hash(password, 12);

  await pool.query('UPDATE users SET password_hash = $1 WHERE id = $2', [hash, resetRow.user_id]);
  await pool.query('UPDATE password_reset_tokens SET used = true WHERE id = $1', [resetRow.id]);
  await pool.query('DELETE FROM refresh_tokens WHERE user_id = $1', [resetRow.user_id]);

  await notify(resetRow.user_id, {
    audience: 'customer', type: 'warning', link: '/settings',
    title: 'Your password was reset', message: "All devices were signed out. If this wasn't you, reset your password again.",
  });
  res.json({ message: 'Password reset successfully. Please log in.' });
}

module.exports = { register, login, refresh, logout, me, forgotPassword, verifyResetOtp, resetPassword, changePassword };
