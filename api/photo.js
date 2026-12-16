import { sbRequest, verifyPassphrase, verifyPhotoToken } from './_lib.js';

export default async function handler(req, res) {
  if (req.method !== 'GET') {
    return res.status(405).end('Method not allowed');
  }

  const storagePath = String(req.query?.path || '').trim();
  const token = String(req.query?.token || '').trim();
  const headerPass = req.headers['x-app-password'];

  // Prevent path traversal; only allow Rxxx/Rxxx_n.jpg style paths
  if (!/^[A-Za-z0-9_-]+\/[A-Za-z0-9_.-]+\.(jpg|jpeg|png|webp)$/i.test(storagePath)) {
    return res.status(400).end('Invalid path');
  }

  if (!verifyPhotoToken(storagePath, token) && !verifyPassphrase(headerPass)) {
    return res.status(401).end('Unauthorized');
  }

  try {
    const encodedPath = storagePath
      .split('/')
      .map((seg) => encodeURIComponent(seg))
      .join('/');
    const upstream = await sbRequest(`/storage/v1/object/receipt-photos/${encodedPath}`, {
      method: 'GET',
      rawResponse: true,
    });

    if (!upstream.ok) {
      return res.status(upstream.status).end('Photo not found');
    }

    const contentType = upstream.headers.get('content-type') || 'image/jpeg';
    const arrBuf = await upstream.arrayBuffer();
    res.setHeader('Content-Type', contentType);
    res.setHeader('Cache-Control', 'private, max-age=86400');
    return res.status(200).send(Buffer.from(arrBuf));
  } catch (err) {
    return res.status(500).end(err.message || 'Failed to load photo');
  }
}
