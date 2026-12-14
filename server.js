require("dotenv").config();

const express = require("express");
const bcrypt = require("bcryptjs");
const jwt = require("jsonwebtoken");
const crypto = require("node:crypto");
const pool = require("./models/db");
const User = require("./models/User")(pool);
const mailer = require("./utils/mailer");
const { verificationHash, passwordResetHash, emailChangeHash } = require("./utils/codeHashes");
const authenticatedUserId = require("./middleware/authenticatedUserId")(jwt);

if (!process.env.JWT_SECRET) {
    throw new Error("Thiếu JWT_SECRET trong file .env");
}

const app = express();
app.use(express.json({ limit: "2mb" }));
// HttpURLConnection trên Android không hỗ trợ PATCH trực tiếp.
app.use((req, res, next) => {
    if (req.method === "POST" && req.get("X-HTTP-Method-Override") === "PATCH") {
        req.method = "PATCH";
    }
    next();
});

// Kiểm tra API có đang chạy
app.get("/api/health", (req, res) => {
    res.json({
        status: "ok",
        message: "Language App API đang chạy"
    });
});

// Kiểm tra kết nối database; chỉ dùng để thử trên máy
app.get("/api/users/count", async (req, res) => {
    try {
        const result = await User.count();

        res.json({
            total: Number(result.rows[0].total)
        });
    } catch (error) {
        console.error("Lỗi PostgreSQL:", error.message);
        res.status(500).json({
            error: "Không đọc được cơ sở dữ liệu"
        });
    }
});


app.use(require("./routes/auth")({
    pool, mailer, bcrypt, jwt, crypto, verificationHash, passwordResetHash
}));
app.use(require("./routes/words")({ pool, crypto, authenticatedUserId }));
app.use(require("./routes/sync")({ pool, crypto, authenticatedUserId }));
app.use(require("./routes/study")({ pool, crypto, authenticatedUserId }));
app.use(require("./routes/reading")({ pool, authenticatedUserId }));
app.use(require("./routes/listening")({ pool, authenticatedUserId }));
app.use(require("./routes/users")({
    pool, mailer, bcrypt, jwt, crypto, emailChangeHash
}));
app.use(require("./routes/admin")({ pool, jwt, bcrypt, crypto }));

const port = Number(process.env.PORT || 3000);
app.listen(port, () => {
    console.log(`API chạy tại http://localhost:${port}`);
});
