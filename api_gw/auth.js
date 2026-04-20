/**
 * Auth Module — JWT Authentication & Authorization
 * HospitalCore PoC
 * 
 * Mock users with hashed passwords + JWT token issuance/validation.
 */
const jwt = require('jsonwebtoken');
const bcrypt = require('bcryptjs');

// ─── Config ───────────────────────────────────────────
const JWT_SECRET = process.env.JWT_SECRET || 'hospitalcore-poc-secret-2026';
const JWT_EXPIRES_IN = '8h'; // Sessão de plantão médico

// ─── Roles ────────────────────────────────────────────
const ROLES = {
    MEDICO: 'medico',
    ENFERMEIRO: 'enfermeiro',
    FARMACEUTICO: 'farmaceutico',
    ADMIN: 'admin',
    RECEPCIONISTA: 'recepcionista'
};

// ─── Mock User Database ───────────────────────────────
// Passwords are pre-hashed with bcrypt (10 rounds)
// Plain passwords for reference: medico123, enfermeiro123, admin123
const USERS = [
    {
        id: 'usr-001',
        username: 'dr.carlos',
        passwordHash: bcrypt.hashSync('medico123', 10),
        name: 'Dr. Carlos Eduardo Mendes',
        role: ROLES.MEDICO,
        crm: 'CRM-SP 123456',
        specialty: 'Ortopedia',
        avatar: 'CE'
    },
    {
        id: 'usr-002',
        username: 'enf.ana',
        passwordHash: bcrypt.hashSync('enfermeiro123', 10),
        name: 'Ana Paula Ferreira',
        role: ROLES.ENFERMEIRO,
        coren: 'COREN-SP 654321',
        sector: 'UTI Adulto',
        avatar: 'AF'
    },
    {
        id: 'usr-003',
        username: 'admin',
        passwordHash: bcrypt.hashSync('admin123', 10),
        name: 'Administrador do Sistema',
        role: ROLES.ADMIN,
        avatar: 'AD'
    },
    {
        id: 'usr-004',
        username: 'farm.lucia',
        passwordHash: bcrypt.hashSync('farm123', 10),
        name: 'Lúcia Santos',
        role: ROLES.FARMACEUTICO,
        crf: 'CRF-SP 98765',
        avatar: 'LS'
    },
    {
        id: 'usr-005',
        username: 'recep.maria',
        passwordHash: bcrypt.hashSync('recep123', 10),
        name: 'Maria da Conceição',
        role: ROLES.RECEPCIONISTA,
        avatar: 'MC'
    }
];

// ─── Login ────────────────────────────────────────────
function authenticate(username, password) {
    const user = USERS.find(u => u.username === username);
    if (!user) return null;

    const valid = bcrypt.compareSync(password, user.passwordHash);
    if (!valid) return null;

    // Generate JWT
    const payload = {
        sub: user.id,
        username: user.username,
        name: user.name,
        role: user.role,
        avatar: user.avatar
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
function authMiddleware(req, res, next) {
    const authHeader = req.headers['authorization'];

    if (!authHeader || !authHeader.startsWith('Bearer ')) {
        return res.status(401).json({
            error: 'Acesso negado. Token JWT não fornecido.',
            code: 'AUTH_MISSING_TOKEN'
        });
    }

    const token = authHeader.split(' ')[1];

    try {
        const decoded = jwt.verify(token, JWT_SECRET);
        req.user = decoded; // Attach user info to request
        next();
    } catch (err) {
        if (err.name === 'TokenExpiredError') {
            return res.status(401).json({
                error: 'Sessão expirada. Faça login novamente.',
                code: 'AUTH_TOKEN_EXPIRED'
            });
        }
        return res.status(403).json({
            error: 'Token JWT inválido.',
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
                error: `Acesso proibido. Requer perfil: ${roles.join(' ou ')}.`,
                code: 'AUTH_INSUFFICIENT_ROLE',
                requiredRoles: roles,
                currentRole: req.user.role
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
    ROLES
};
