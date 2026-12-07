/**
 * Auth Module — JWT Authentication & Authorization
 * HospitalCore PoC (hardened)
 *
 * - JWT secret obrigatório via ambiente (sem fallback fraco).
 * - Token entregue em cookie HttpOnly (ver index.js) e, opcionalmente, no corpo
 *   para clientes de API.
 * - Usuários de demonstração só são semeados quando ALLOW_DEMO_USERS !== 'false'.
 *   Em produção, troque por uma base real de usuários.
 */
const jwt = require('jsonwebtoken');
const bcrypt = require('bcryptjs');

// ─── Config ───────────────────────────────────────────
const JWT_SECRET = process.env.JWT_SECRET;
if (!JWT_SECRET || JWT_SECRET.length < 32) {
    throw new Error(
        'JWT_SECRET ausente ou muito curto. Defina um segredo com 32+ caracteres ' +
        '(ex.: `openssl rand -hex 32`) nas variáveis de ambiente.'
    );
}
const JWT_EXPIRES_IN = '8h'; // Sessão de plantão médico
const ALLOW_DEMO_USERS = process.env.ALLOW_DEMO_USERS !== 'false';

// ─── Roles ────────────────────────────────────────────
const ROLES = {
    MEDICO: 'medico',
    ENFERMEIRO: 'enfermeiro',
    FARMACEUTICO: 'farmaceutico',
    ADMIN: 'admin',
    RECEPCIONISTA: 'recepcionista'
};

// Perfis que podem acessar dados clínicos (PHI) de pacientes.
const PHI_ROLES = [ROLES.MEDICO, ROLES.ENFERMEIRO, ROLES.ADMIN];

// ─── User Store ───────────────────────────────────────
// Em produção, NÃO use usuários de demonstração. Injete um store real
// (banco/IdP) e defina ALLOW_DEMO_USERS=false.
function buildDemoUsers() {
    const seeds = [
        { id: 'usr-001', username: 'dr.carlos', password: 'medico123', name: 'Dr. Carlos Eduardo Mendes', role: ROLES.MEDICO, crm: 'CRM-SP 123456', specialty: 'Ortopedia', avatar: 'CE' },
        { id: 'usr-002', username: 'enf.ana', password: 'enfermeiro123', name: 'Ana Paula Ferreira', role: ROLES.ENFERMEIRO, coren: 'COREN-SP 654321', sector: 'UTI Adulto', avatar: 'AF' },
        { id: 'usr-003', username: 'admin', password: 'admin123', name: 'Administrador do Sistema', role: ROLES.ADMIN, avatar: 'AD' },
        { id: 'usr-004', username: 'farm.lucia', password: 'farm123', name: 'Lúcia Santos', role: ROLES.FARMACEUTICO, crf: 'CRF-SP 98765', avatar: 'LS' },
        { id: 'usr-005', username: 'recep.maria', password: 'recep123', name: 'Maria da Conceição', role: ROLES.RECEPCIONISTA, avatar: 'MC' }
    ];
    return seeds.map(s => ({
        id: s.id,
        username: s.username,
        passwordHash: bcrypt.hashSync(s.password, 10),
        name: s.name,
        role: s.role,
        crm: s.crm,
        coren: s.coren,
        crf: s.crf,
        specialty: s.specialty,
        sector: s.sector,
        avatar: s.avatar
    }));
}

const USERS = ALLOW_DEMO_USERS ? buildDemoUsers() : [];
// Hash descartável para manter tempo de resposta constante quando o usuário não existe.
const DUMMY_HASH = bcrypt.hashSync('timing-equalizer', 10);
if (ALLOW_DEMO_USERS) {
    console.warn('[AUTH] Usuários de DEMONSTRAÇÃO ativos (ALLOW_DEMO_USERS). NÃO use em produção.');
}

// ─── Login ────────────────────────────────────────────
function authenticate(username, password) {
    if (typeof username !== 'string' || typeof password !== 'string') return null;
    const user = USERS.find(u => u.username === username);
    if (!user) {
        // Comparação "dummy" para reduzir diferença de tempo (user enumeration).
        bcrypt.compareSync(password, DUMMY_HASH);
        return null;
    }

    const valid = bcrypt.compareSync(password, user.passwordHash);
    if (!valid) return null;

    const payload = {
        sub: user.id,
        username: user.username,
        name: user.name,
        role: user.role,
        avatar: user.avatar,
        crm: user.crm || null,
        specialty: user.specialty || null
    };

    const token = jwt.sign(payload, JWT_SECRET, { expiresIn: JWT_EXPIRES_IN });

    return {
        token,
        user: {
            id: user.id,
            username: user.username,
            name: user.name,
            role: user.role,
            specialty: user.specialty || null,
            crm: user.crm || null,
            coren: user.coren || null,
            crf: user.crf || null,
            sector: user.sector || null,
            avatar: user.avatar
        }
    };
}

// ─── JWT Middleware ────────────────────────────────────
function extractToken(req) {
    if (req.cookies && req.cookies.hc_token) return req.cookies.hc_token;
    const authHeader = req.headers['authorization'];
    if (authHeader && authHeader.startsWith('Bearer ')) return authHeader.slice(7);
    return null;
}

function authMiddleware(req, res, next) {
    const token = extractToken(req);

    if (!token) {
        return res.status(401).json({
            error: 'Acesso negado. Autenticação necessária.',
            code: 'AUTH_MISSING_TOKEN'
        });
    }

    try {
        req.user = jwt.verify(token, JWT_SECRET);
        next();
    } catch (err) {
        if (err.name === 'TokenExpiredError') {
            return res.status(401).json({
                error: 'Sessão expirada. Faça login novamente.',
                code: 'AUTH_TOKEN_EXPIRED'
            });
        }
        return res.status(403).json({
            error: 'Token inválido.',
            code: 'AUTH_INVALID_TOKEN'
        });
    }
}

// ─── Role-Based Authorization ─────────────────────────
function requireRole(...roles) {
    return (req, res, next) => {
        if (!req.user) {
            return res.status(401).json({ error: 'Não autenticado.', code: 'AUTH_NOT_AUTHENTICATED' });
        }
        if (!roles.includes(req.user.role)) {
            return res.status(403).json({
                error: 'Acesso proibido. Perfil sem permissão.',
                code: 'AUTH_INSUFFICIENT_ROLE'
            });
        }
        next();
    };
}

// ─── Verify Token (for frontend status check) ────────
function verifyToken(token) {
    try {
        return jwt.verify(token, JWT_SECRET);
    } catch {
        return null;
    }
}

module.exports = {
    authenticate,
    authMiddleware,
    requireRole,
    verifyToken,
    extractToken,
    ROLES,
    PHI_ROLES,
    JWT_EXPIRES_IN
};
