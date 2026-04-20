const express = require('express');
const cors = require('cors');
const axios = require('axios');
const path = require('path');
const fs = require('fs');
const multer = require('multer');
const PDFDocument = require('pdfkit');
const sharp = require('sharp');
const { authenticate, authMiddleware, requireRole, verifyToken, ROLES } = require('./auth');

const app = express();
const PORT = 3000;

const COPILOT_SVC_URL = process.env.COPILOT_SVC_URL || 'http://localhost:8000/api/copilot';
const EXAMS_DIR = path.join(__dirname, 'public', 'exams');

// Ensure exams directory exists
if (!fs.existsSync(EXAMS_DIR)) {
    fs.mkdirSync(EXAMS_DIR, { recursive: true });
}

app.use(cors());
app.use(express.json());
app.use('/pacs', express.static(path.join(__dirname, 'public')));
app.use('/exams', express.static(EXAMS_DIR));

// Serve frontend (web_prof)
app.use(express.static(path.join(__dirname, '..', 'web_prof')));

// ─── Multer config for photo uploads ──────────────────
const upload = multer({
    storage: multer.memoryStorage(),
    limits: { fileSize: 15 * 1024 * 1024 }, // 15MB max per file
    fileFilter: (req, file, cb) => {
        const allowed = ['image/jpeg', 'image/png', 'image/webp', 'image/heic', 'image/heif'];
        if (allowed.includes(file.mimetype)) {
            cb(null, true);
        } else {
            cb(new Error(`Formato não suportado: ${file.mimetype}. Use JPEG, PNG ou WebP.`));
        }
    }
});

// ═══════════════════════════════════════════════════════
// PUBLIC ROUTES (no auth)
// ═══════════════════════════════════════════════════════

// ─── Login ────────────────────────────────────────────
app.post('/api/auth/login', (req, res) => {
    const { username, password } = req.body;

    if (!username || !password) {
        return res.status(400).json({ error: 'Usuário e senha são obrigatórios.' });
    }

    const result = authenticate(username, password);
    if (!result) {
        return res.status(401).json({ error: 'Credenciais inválidas.' });
    }

    console.log(`[AUTH] Login bem-sucedido: ${result.user.name} (${result.user.role})`);
    return res.json(result);
});

// ─── Verify token status ─────────────────────────────
app.get('/api/auth/verify', (req, res) => {
    const authHeader = req.headers['authorization'];
    if (!authHeader || !authHeader.startsWith('Bearer ')) {
        return res.status(401).json({ valid: false });
    }
    const decoded = verifyToken(authHeader.split(' ')[1]);
    if (!decoded) {
        return res.status(401).json({ valid: false });
    }
    return res.json({ valid: true, user: decoded });
});

// ═══════════════════════════════════════════════════════
// PROTECTED ROUTES (require JWT)
// ═══════════════════════════════════════════════════════

// ─── Clinical Copilot: Summarize patient ──────────────
app.get('/api/gateway/copilot/summarize/:id', authMiddleware, async (req, res) => {
    try {
        const patientId = req.params.id;
        console.log(`[API_GW] Copilot summarize requested by ${req.user.name} for patient ${patientId}`);
        const response = await axios.get(`${COPILOT_SVC_URL}/summarize/${patientId}`);
        return res.json(response.data);
    } catch (error) {
        const status = error.response ? error.response.status : 500;
        return res.status(status).json({ error: "Erro no Gateway de API." });
    }
});

// ─── Voice Structuring ────────────────────────────────
app.post('/api/gateway/voice-structure', authMiddleware, requireRole(ROLES.MEDICO), async (req, res) => {
    try {
        console.log(`[API_GW] Voice structure requested by ${req.user.name}`);
        const response = await axios.post(`${COPILOT_SVC_URL}/structure-note`, req.body);
        return res.json(response.data);
    } catch (error) {
        const status = error.response ? error.response.status : 500;
        return res.status(status).json({ error: "Erro no Gateway de API ao estruturar voz." });
    }
});

// ─── Evolve Plan ──────────────────────────────────────
app.post('/api/gateway/evolve-plan', authMiddleware, requireRole(ROLES.MEDICO), async (req, res) => {
    try {
        console.log(`[API_GW] Evolve plan requested by ${req.user.name}`);
        const response = await axios.post(`${COPILOT_SVC_URL}/evolve-plan`, req.body);
        return res.json(response.data);
    } catch (error) {
        const status = error.response ? error.response.status : 500;
        return res.status(status).json({ error: "Erro no Gateway de API ao evoluir plano." });
    }
});

// ─── Sign Document (ICP-Brasil) ───────────────────────
app.post('/api/gateway/sign-document', authMiddleware, requireRole(ROLES.MEDICO), async (req, res) => {
    try {
        const { provider, documentContent } = req.body;
        console.log(`[API_GW] Assinatura cloud por ${req.user.name} via ${provider}`);
        
        await new Promise(resolve => setTimeout(resolve, 2500));
        
        if (!documentContent) {
            return res.status(400).json({ success: false, error: "Documento vazio." });
        }
        
        return res.json({
            success: true,
            status: "signed",
            signer: req.user.name,
            timestamp: new Date().toISOString(),
            tx_hash: "0x" + Math.random().toString(16).slice(2, 42) + " (ICP-Brasil Assinado)"
        });
    } catch (error) {
        return res.status(500).json({ error: "Erro ao comunicar com a certificadora em nuvem." });
    }
});

// ═══════════════════════════════════════════════════════
// EXAM UPLOAD (Photo → PDF)
// ═══════════════════════════════════════════════════════

app.post('/api/gateway/exams/upload', authMiddleware, upload.array('photos', 20), async (req, res) => {
    try {
        const { patientId, examType } = req.body;

        if (!patientId || !examType) {
            return res.status(400).json({ error: "patientId e examType são obrigatórios." });
        }
        if (!req.files || req.files.length === 0) {
            return res.status(400).json({ error: "Nenhuma foto enviada." });
        }

        console.log(`[API_GW] Upload de ${req.files.length} foto(s) por ${req.user.name} | Paciente: ${patientId} | Tipo: ${examType}`);

        // Create patient exams folder
        const patientDir = path.join(EXAMS_DIR, patientId);
        if (!fs.existsSync(patientDir)) {
            fs.mkdirSync(patientDir, { recursive: true });
        }

        // Generate PDF from photos
        const timestamp = Date.now();
        const safeExamType = examType.replace(/[^a-zA-Z0-9_\-\u00C0-\u024F ]/g, '').replace(/\s+/g, '_');
        const pdfFilename = `${timestamp}_${safeExamType}.pdf`;
        const pdfPath = path.join(patientDir, pdfFilename);

        const doc = new PDFDocument({ autoFirstPage: false });
        const writeStream = fs.createWriteStream(pdfPath);
        doc.pipe(writeStream);

        for (let i = 0; i < req.files.length; i++) {
            const file = req.files[i];

            // Optimize the image with sharp
            const optimized = await sharp(file.buffer)
                .resize(1800, 2400, { fit: 'inside', withoutEnlargement: true })
                .jpeg({ quality: 85 })
                .toBuffer();

            // Add a new page per image
            doc.addPage({ size: 'A4', margin: 30 });

            // Header
            doc.fontSize(10)
               .fillColor('#555')
               .text(`HospitalCore — Exame: ${examType}`, 30, 20)
               .text(`Paciente ID: ${patientId} | Data: ${new Date().toLocaleDateString('pt-BR')} | Pág. ${i + 1}/${req.files.length}`, 30, 35)
               .text(`Enviado por: ${req.user.name} (${req.user.role})`, 30, 50);

            // Separator line
            doc.moveTo(30, 65).lineTo(565, 65).strokeColor('#ccc').stroke();

            // Image
            doc.image(optimized, 30, 75, {
                fit: [535, 700],
                align: 'center',
                valign: 'center'
            });
        }

        doc.end();

        // Wait for PDF to finish writing
        await new Promise((resolve, reject) => {
            writeStream.on('finish', resolve);
            writeStream.on('error', reject);
        });

        const pdfUrl = `/exams/${patientId}/${pdfFilename}`;
        const stats = fs.statSync(pdfPath);

        return res.json({
            success: true,
            pdf: {
                filename: pdfFilename,
                url: pdfUrl,
                examType: examType,
                pages: req.files.length,
                size: stats.size,
                uploadedBy: req.user.name,
                uploadedAt: new Date().toISOString()
            }
        });
    } catch (error) {
        console.error("[API_GW] Erro no upload de exames:", error);
        return res.status(500).json({ error: "Erro ao processar upload de exames: " + error.message });
    }
});

// ─── List patient exams ───────────────────────────────
app.get('/api/gateway/exams/:patientId', authMiddleware, (req, res) => {
    const patientId = req.params.patientId;
    const patientDir = path.join(EXAMS_DIR, patientId);

    if (!fs.existsSync(patientDir)) {
        return res.json({ exams: [] });
    }

    const files = fs.readdirSync(patientDir)
        .filter(f => f.endsWith('.pdf'))
        .map(f => {
            const stats = fs.statSync(path.join(patientDir, f));
            // Parse filename: <timestamp>_<examType>.pdf
            const parts = f.replace('.pdf', '').split('_');
            const ts = parseInt(parts[0], 10);
            const examType = parts.slice(1).join(' ');

            return {
                filename: f,
                url: `/exams/${patientId}/${f}`,
                examType: examType,
                uploadedAt: new Date(ts).toISOString(),
                size: stats.size
            };
        })
        .sort((a, b) => new Date(b.uploadedAt) - new Date(a.uploadedAt));

    return res.json({ exams: files });
});

// ═══════════════════════════════════════════════════════

app.listen(PORT, () => {
    console.log(`[API_GW] API Gateway BFF rodando na porta ${PORT}`);
    console.log(`[API_GW] Usuários disponíveis para login:`);
    console.log(`         dr.carlos / medico123 (Médico Ortopedia)`);
    console.log(`         enf.ana / enfermeiro123 (Enfermagem UTI)`);
    console.log(`         farm.lucia / farm123 (Farmácia)`);
    console.log(`         recep.maria / recep123 (Recepção)`);
    console.log(`         admin / admin123 (Administrador)`);
});
