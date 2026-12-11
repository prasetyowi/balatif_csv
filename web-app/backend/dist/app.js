"use strict";
var __importDefault = (this && this.__importDefault) || function (mod) {
    return (mod && mod.__esModule) ? mod : { "default": mod };
};
Object.defineProperty(exports, "__esModule", { value: true });
exports.createApp = createApp;
const fs_1 = __importDefault(require("fs"));
const path_1 = __importDefault(require("path"));
const express_1 = __importDefault(require("express"));
const cors_1 = __importDefault(require("cors"));
const helmet_1 = __importDefault(require("helmet"));
const env_1 = require("./config/env");
const database_1 = require("./config/database");
const auth_1 = require("./middleware/auth");
const auth_routes_1 = __importDefault(require("./modules/auth/auth.routes"));
const trails_routes_1 = __importDefault(require("./modules/trails/trails.routes"));
const users_routes_1 = __importDefault(require("./modules/users/users.routes"));
const machines_routes_1 = __importDefault(require("./modules/machines/machines.routes"));
const menus_routes_1 = __importDefault(require("./modules/menus/menus.routes"));
const permissions_routes_1 = __importDefault(require("./modules/permissions/permissions.routes"));
const qc_routes_1 = __importDefault(require("./modules/qc/qc.routes"));
const lab_routes_1 = __importDefault(require("./modules/lab/lab.routes"));
const calibrations_routes_1 = __importDefault(require("./modules/calibrations/calibrations.routes"));
const bpom_routes_1 = __importDefault(require("./modules/audit/bpom.routes"));
const production_routes_1 = __importDefault(require("./modules/production/production.routes"));
const approvals_routes_1 = __importDefault(require("./modules/approvals/approvals.routes"));
const reports_routes_1 = __importDefault(require("./modules/reports/reports.routes"));
const time_1 = require("./utils/time");
function createApp() {
    const app = (0, express_1.default)();
    app.use((0, helmet_1.default)({
        crossOriginResourcePolicy: { policy: 'cross-origin' },
        contentSecurityPolicy: {
            directives: {
                defaultSrc: ["'self'"],
                scriptSrc: ["'self'", "'unsafe-inline'"],
                styleSrc: ["'self'", "'unsafe-inline'"],
                imgSrc: ["'self'", 'data:', 'blob:'],
                frameSrc: ["'self'", 'blob:'],
                objectSrc: ["'self'", 'blob:'],
                upgradeInsecureRequests: null,
            },
        },
    }));
    app.use((0, cors_1.default)({
        origin: env_1.env.corsOrigin,
        credentials: true,
    }));
    app.use(express_1.default.json({ limit: '25mb' }));
    app.use(express_1.default.urlencoded({ extended: true, limit: '25mb' }));
    app.use(auth_1.attachClientIp);
    app.get('/api/health', async (_req, res) => {
        try {
            const dbStatus = await (0, database_1.testDatabaseConnection)();
            res.json({
                status: 'OK',
                service: 'balatif-csv-backend',
                server_time_wib: (0, time_1.formatWibIso)(),
                timezone: env_1.env.timezoneOffset,
                database: dbStatus,
            });
        }
        catch (err) {
            res.status(500).json({ status: 'ERROR', error: err.message });
        }
    });
    app.use('/api/auth', auth_routes_1.default);
    app.use('/api/users', users_routes_1.default);
    app.use('/api/machines', machines_routes_1.default);
    app.use('/api/menus', menus_routes_1.default);
    app.use('/api/permissions', permissions_routes_1.default);
    app.use('/api/qc', qc_routes_1.default);
    app.use('/api/lab', lab_routes_1.default);
    app.use('/api/calibrations', calibrations_routes_1.default);
    app.use('/api/audit', bpom_routes_1.default);
    app.use('/api/production', production_routes_1.default);
    app.use('/api/approvals', approvals_routes_1.default);
    app.use('/api/reports', reports_routes_1.default);
    app.use('/api/trails', trails_routes_1.default);
    const frontendDist = path_1.default.resolve(__dirname, '../../frontend/dist');
    if (fs_1.default.existsSync(path_1.default.join(frontendDist, 'index.html'))) {
        app.use(express_1.default.static(frontendDist));
        app.get('*', (req, res, next) => {
            if (req.path.startsWith('/api/')) {
                next();
                return;
            }
            res.sendFile(path_1.default.join(frontendDist, 'index.html'));
        });
    }
    else {
        app.get('/', (_req, res) => {
            res.json({
                service: 'balatif-csv-backend',
                message: 'API Backend aktif. Jalankan frontend dev server di http://localhost:5173 atau build web-app/frontend terlebih dahulu.',
                health: '/api/health',
            });
        });
    }
    return app;
}
