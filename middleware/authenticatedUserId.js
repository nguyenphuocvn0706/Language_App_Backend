module.exports = (jwt) => function authenticatedUserId(req, res) {
    const header = req.headers.authorization || "";
    if (!header.startsWith("Bearer ")) {
        res.status(401).json({ error: "Bạn cần đăng nhập" });
        return null;
    }
    try {
        return jwt.verify(header.slice(7), process.env.JWT_SECRET,
            { algorithms: ["HS256"] }).userId;
    } catch {
        res.status(401).json({ error: "Phiên đăng nhập không hợp lệ hoặc đã hết hạn" });
        return null;
    }
};
