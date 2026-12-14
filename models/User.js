module.exports = (pool) => ({
    count() {
        return pool.query("SELECT COUNT(*) AS total FROM users");
    },
    findRoleById(id) {
        return pool.query("SELECT role FROM users WHERE id = $1", [id]);
    },
    listForAdmin() {
        return pool.query("SELECT id, email, display_name, role FROM users ORDER BY id");
    }
});
