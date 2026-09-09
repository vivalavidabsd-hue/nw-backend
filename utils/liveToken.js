const crypto = require("crypto");

// Shared secret must match the one configured in the MiroTalk servers (.env)
const SECRET = process.env.LIVE_TOKEN_SECRET || "change-me-live-token-secret";
// Full-session validity in seconds (instructor/student keep access for the whole class)
const TTL_SECONDS = Number(process.env.LIVE_TOKEN_TTL_SECONDS || 60 * 60 * 12);

function b64url(buf) {
  return Buffer.from(buf).toString("base64url");
}

// Sign a live-class access token bound to a specific room + user + role
function signLiveToken({ room, name, role, uid }) {
  const payload = b64url(
    JSON.stringify({
      room,
      name: name || "",
      role: role || "student",
      uid: uid || "",
      exp: Math.floor(Date.now() / 1000) + TTL_SECONDS,
    })
  );
  const sig = crypto.createHmac("sha256", SECRET).update(payload).digest("base64url");
  return `${payload}.${sig}`;
}

// Validate a live-class access token. Returns decoded payload or null.
function verifyLiveToken(token) {
  if (!token || typeof token !== "string") return null;
  const parts = token.split(".");
  if (parts.length !== 2) return null;

  const [payload, sig] = parts;
  const expected = crypto.createHmac("sha256", SECRET).update(payload).digest("base64url");

  let sigBuf, expectedBuf;
  try {
    sigBuf = Buffer.from(sig, "base64url");
    expectedBuf = Buffer.from(expected, "base64url");
  } catch {
    return null;
  }
  if (sigBuf.length !== expectedBuf.length || !crypto.timingSafeEqual(sigBuf, expectedBuf)) {
    return null;
  }

  try {
    const data = JSON.parse(Buffer.from(payload, "base64url").toString("utf8"));
    if (!data.room || !data.exp || data.exp < Math.floor(Date.now() / 1000)) return null;
    return data;
  } catch {
    return null;
  }
}

module.exports = { signLiveToken, verifyLiveToken };
