const crypto = require("node:crypto");

function verificationHash(userId, code) {
    return crypto.createHmac("sha256", process.env.JWT_SECRET)
        .update(`${userId}:${code}`).digest("hex");
}

function passwordResetHash(userId, code) {
    return crypto.createHmac("sha256", process.env.JWT_SECRET)
        .update(`password-reset:${userId}:${code}`).digest("hex");
}

function emailChangeHash(userId, newEmail, code) {
    return crypto.createHmac("sha256", process.env.JWT_SECRET)
        .update(`email-change:${userId}:${newEmail}:${code}`).digest("hex");
}

module.exports = { verificationHash, passwordResetHash, emailChangeHash };
