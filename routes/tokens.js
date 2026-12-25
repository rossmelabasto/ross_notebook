// routes/tokens.js — crear, ver y revocar tokens de la API (solo con la sesión del navegador)
import { Router } from 'express';
import { fail, intParam, limiter, requireAuth } from '../lib/http.js';
import { createToken, listTokens, revokeToken } from '../lib/tokens.js';

export const router = Router();

router.get('/tokens', requireAuth, (req, res) => {
  res.json({ tokens: listTokens(req.user.id) });
});

router.post('/tokens', requireAuth, limiter('tokens', 10, 60 * 60_000), (req, res) => {
  const { name, scopes, days } = req.body || {};
  const { token, info } = createToken(req.user, { name, scopes, days });
  res.status(201).json({ token, info });
});

router.delete('/tokens/:id', requireAuth, (req, res) => {
  if (!revokeToken(req.user.id, intParam(req.params.id))) fail(404, 'token_not_found', 'Token not found');
  res.json({ ok: true });
});
