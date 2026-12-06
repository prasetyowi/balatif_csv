"use strict";
var __importDefault = (this && this.__importDefault) || function (mod) {
    return (mod && mod.__esModule) ? mod : { "default": mod };
};
Object.defineProperty(exports, "__esModule", { value: true });
const fs_1 = __importDefault(require("fs"));
const app_1 = require("./app");
const env_1 = require("./config/env");
const initSqlite_1 = require("./scripts/initSqlite");
async function start() {
    fs_1.default.mkdirSync(env_1.env.pdfStorageDir, { recursive: true });
    fs_1.default.mkdirSync(env_1.env.certStorageDir, { recursive: true });
    if (env_1.env.dbDriver === 'sqlite') {
        (0, initSqlite_1.initializeSqliteDatabase)(env_1.env.sqliteDbPath, false);
    }
    const app = (0, app_1.createApp)();
    app.listen(env_1.env.port, () => {
        console.log(`[Balatif CSV Backend] running on http://localhost:${env_1.env.port} (DB=${env_1.env.dbDriver}, TZ=${env_1.env.timezoneOffset})`);
    });
}
start().catch((err) => {
    console.error('Failed to start server:', err);
    process.exit(1);
});
