// pdf_docs.js — Geração de documentos clínicos em PDF (A4)
const PDFDocument = require('pdfkit');
const QRCode = require('qrcode');

const LEFT = 50;
const RIGHT = 545;
const WIDTH = RIGHT - LEFT;

// O que o papel pode afirmar sobre a assinatura. Este PoC não tem assinatura digital
// com validade (ICP-Brasil ou equivalente): o modo "digital" é uma simulação e o PDF
// tem de dizer isso em cada página. Função pura, coberta por teste.
function documentStamp(doc) {
    const sig = doc && doc.signature;
    if (!sig) {
        return {
            state: 'draft',
            statusLabel: 'Rascunho — não emitido',
            watermark: 'RASCUNHO — SEM VALIDADE',
            signatureNote: 'Rascunho. Documento não emitido.'
        };
    }
    if (sig.mode === 'digital') {
        const when = sig.signedAt ? new Date(sig.signedAt).toLocaleString('pt-BR') : '';
        return {
            state: 'simulated',
            statusLabel: 'Assinatura digital simulada — sem validade jurídica',
            watermark: 'SIMULAÇÃO — SEM VALIDADE',
            signatureNote: 'ASSINATURA DIGITAL SIMULADA — SEM VALIDADE JURÍDICA' + (when ? ' • ' + when : '')
        };
    }
    return {
        state: 'manual',
        statusLabel: 'Emitido por sistema de demonstração — sem validade',
        // Assinado à mão, o papel passaria por documento. Enquanto isto for um PoC,
        // o modo manual também sai marcado.
        watermark: 'DEMONSTRAÇÃO — SEM VALIDADE',
        signatureNote: 'SISTEMA DE DEMONSTRAÇÃO — DOCUMENTO SEM VALIDADE, MESMO ASSINADO À MÃO'
    };
}

// Quem aparece no cabeçalho e na linha de assinatura: quem assinou; se ainda não foi
// assinado, quem redigiu. Nunca quem está com a sessão aberta baixando o arquivo.
function professionalFor(doc) {
    const pick = p => ({
        name: (p && typeof p.name === 'string') ? p.name : '',
        crm: (p && typeof p.crm === 'string') ? p.crm : '',
        specialty: (p && typeof p.specialty === 'string') ? p.specialty : ''
    });
    const signer = doc && doc.signature && doc.signature.signer;
    if (signer && signer.name) return pick(signer);
    if (doc && doc.authorInfo && doc.authorInfo.name) return pick(doc.authorInfo);
    return pick({ name: doc && typeof doc.author === 'string' ? doc.author : '' });
}

async function buildDocumentPdf({ doc, patient, clinic }) {
    const professional = professionalFor(doc);
    const stamp = documentStamp(doc);
    const verifyBase = (clinic && clinic.verifyBaseUrl) || 'http://localhost:3000';
    const qrPayload = verifyBase + '/verify/' + doc.id + '#' + String(doc.hash || '').slice(0, 16);
    let qrBuf = null;
    try { qrBuf = await QRCode.toBuffer(qrPayload, { margin: 0, width: 140 }); } catch (e) { qrBuf = null; }

    const chunks = [];
    const pdf = new PDFDocument({
        size: 'A4',
        margins: { top: 40, bottom: 60, left: LEFT, right: LEFT },
        bufferPages: true,
        info: { Title: doc.typeLabel || doc.type, Author: professional.name || '', Subject: doc.seqLabel || '' }
    });
    pdf.on('data', c => chunks.push(c));
    const done = new Promise((resolve) => pdf.on('end', () => resolve(Buffer.concat(chunks))));

    const vias = doc.vias === 2 ? 2 : 1;
    for (let v = 1; v <= vias; v++) {
        if (v > 1) pdf.addPage();
        renderVia(pdf, { doc, patient, professional, clinic, via: v, vias, stamp });
    }

    const range = pdf.bufferedPageRange();
    for (let i = 0; i < range.count; i++) {
        pdf.switchToPage(range.start + i);
        if (stamp.watermark) renderWatermark(pdf, stamp.watermark);
        renderFooter(pdf, { doc, qrBuf, page: i + 1, total: range.count });
    }
    pdf.end();
    return done;
}

// Marca diagonal em todas as páginas de documento que não é válido.
function renderWatermark(pdf, text) {
    pdf.save();
    pdf.rotate(-35, { origin: [297, 420] });
    pdf.font('Helvetica-Bold').fontSize(40).fillColor('#b91c1c').fillOpacity(0.18)
        .text(text, 0, 400, { width: 595, align: 'center', lineBreak: false });
    pdf.restore();
    pdf.fillOpacity(1).fillColor('#000');
}

function renderVia(pdf, { doc, patient, professional, clinic, via, vias, stamp }) {
    const viacol = '#1E3A5F';

    pdf.font('Helvetica-Bold').fontSize(13).fillColor(viacol)
        .text((clinic && clinic.name) || 'HospitalCore', LEFT, 40, { width: WIDTH, align: 'center' });

    const contact = [clinic && clinic.address, clinic && clinic.phone, clinic && clinic.email, clinic && clinic.cnpj ? 'CNPJ ' + clinic.cnpj : '']
        .filter(Boolean).join('  •  ');
    if (contact) pdf.font('Helvetica').fontSize(7.5).fillColor('#555')
        .text(contact, LEFT, pdf.y + 1, { width: WIDTH, align: 'center' });

    pdf.moveDown(0.5);
    pdf.font('Helvetica-Bold').fontSize(9).fillColor('#000').text(professional.name || '', LEFT, pdf.y);
    pdf.font('Helvetica').fontSize(8).fillColor('#333')
        .text([professional.crm, professional.specialty].filter(Boolean).join('  •  '), LEFT, pdf.y);

    pdf.moveTo(LEFT, pdf.y + 3).lineTo(RIGHT, pdf.y + 3).strokeColor('#cccccc').stroke();
    pdf.moveDown(0.7);

    const bandY = pdf.y;
    pdf.rect(LEFT, bandY, WIDTH, 22).fill(viacol);
    pdf.fillColor('#ffffff').font('Helvetica-Bold').fontSize(11)
        .text(doc.typeLabel || doc.type, LEFT + 8, bandY + 6, { width: WIDTH - 16, align: 'center' });
    pdf.fillColor('#000').y = bandY + 28;

    if (vias > 1) {
        const label = via === 1 ? '1ª VIA — FARMÁCIA / RETENÇÃO' : '2ª VIA — PACIENTE';
        pdf.font('Helvetica-Bold').fontSize(8).fillColor('#b45309').text(label, LEFT, pdf.y, { width: WIDTH, align: 'right' });
        pdf.save();
        pdf.rotate(45, { origin: [300, 400] });
        pdf.font('Helvetica-Bold').fontSize(56).fillColor('#f2f2f2').text(label, 60, 360, { opacity: 0.5 });
        pdf.restore();
        pdf.fillColor('#000');
    }

    pdf.font('Helvetica').fontSize(8).fillColor('#555')
        .text((doc.seqLabel || '') + '   •   ' + new Date(doc.createdAt).toLocaleString('pt-BR'), LEFT, pdf.y, { width: WIDTH, align: 'right' });
    pdf.moveDown(0.6);

    // Bloco do paciente
    pdf.font('Helvetica-Bold').fontSize(9).fillColor('#000').text('Paciente: ', { continued: true });
    pdf.font('Helvetica').text((patient && patient.name) || '---');
    const meta = [];
    if (patient && patient.document) meta.push('Doc: ' + patient.document);
    if (patient && patient.age != null) meta.push('Idade: ' + patient.age);
    if (patient && patient.gender) meta.push('Sexo: ' + patient.gender);
    if (patient && patient.insurance) meta.push('Convênio: ' + patient.insurance);
    if (meta.length) pdf.fontSize(8).fillColor('#333').text(meta.join('    '));
    pdf.moveDown(0.6);
    pdf.fillColor('#000');

    renderBody(pdf, doc);

    // Assinatura
    const sigY = Math.min(pdf.y + 40, 730);
    pdf.moveTo(130, sigY).lineTo(430, sigY).strokeColor('#000').stroke();
    pdf.font('Helvetica-Bold').fontSize(9).fillColor('#000').text(professional.name || '', 130, sigY + 3, { width: 300, align: 'center' });
    pdf.font('Helvetica').fontSize(8).fillColor('#333')
        .text([professional.crm, professional.specialty].filter(Boolean).join('  •  '), 130, sigY + 15, { width: 300, align: 'center' });
    pdf.font('Helvetica-Bold').fontSize(7).fillColor('#b91c1c')
        .text(stamp.signatureNote, 80, sigY + 27, { width: 400, align: 'center' });
    pdf.fillColor('#000');
}

function renderBody(pdf, doc) {
    const f = doc.fields || {};
    const type = doc.type;
    pdf.font('Helvetica').fontSize(10).fillColor('#000');

    const para = (label, val) => {
        if (!val) return;
        pdf.font('Helvetica-Bold').text(label + ': ', { continued: true });
        pdf.font('Helvetica').text(String(val));
        pdf.moveDown(0.35);
    };

    // Lista vinda de registro antigo pode trazer item nulo: filtra em vez de quebrar o PDF.
    const objs = v => (Array.isArray(v) ? v.filter(it => it && typeof it === 'object') : []);

    if (['receituario_simples', 'receita_controle_especial', 'receita_antimicrobiano', 'prescricao'].includes(type)) {
        const items = objs(f.items);
        items.forEach((it, i) => {
            pdf.font('Helvetica-Bold').text((i + 1) + ') ' + (it.medicamento || ''));
            pdf.font('Helvetica');
            if (it.apresentacao) pdf.text('Apresentação: ' + it.apresentacao);
            pdf.text('Quantidade: ' + (it.quantidade || '-') + '    Via: ' + (it.via || '-') + '    Duração: ' + (it.duracao || '-'));
            if (it.posologia) pdf.text('Posologia: ' + it.posologia);
            pdf.moveDown(0.4);
        });
        if (f.texto) { pdf.text(f.texto); pdf.moveDown(0.3); }
        if (f.observacoes) { pdf.font('Helvetica-Oblique').text('Obs.: ' + f.observacoes); pdf.font('Helvetica'); }
        return;
    }

    if (type === 'atestado') {
        let txt = 'Atesto, para os devidos fins, que o(a) paciente acima identificado(a) esteve sob meus cuidados médicos';
        if (f.dias) txt += ', necessitando de afastamento de suas atividades por ' + f.dias + ' dia(s)';
        if (f.finalidade) txt += ', para fins de ' + f.finalidade;
        txt += '.';
        pdf.text(txt); pdf.moveDown(0.5);
        if (f.cid) para('CID', f.cid);
        if (f.texto) pdf.text(f.texto);
        return;
    }

    if (type === 'declaracao_comparecimento') {
        pdf.text('Declaro, para os devidos fins, que o(a) paciente acima identificado(a) compareceu a esta unidade para atendimento médico'
            + (f.data ? ' em ' + f.data : '') + (f.hora ? ' às ' + f.hora + 'h' : '') + '.');
        pdf.moveDown(0.5);
        if (f.texto) pdf.text(f.texto);
        return;
    }

    if (type === 'pedido_exames') {
        const exames = objs(f.exames);
        exames.forEach((ex, i) => {
            pdf.font('Helvetica-Bold').text((i + 1) + ') ' + (ex.nome || ''));
            pdf.font('Helvetica');
            if (ex.indicacao) pdf.text('Indicação: ' + ex.indicacao);
            if (ex.urgencia) pdf.text('Urgência: ' + ex.urgencia);
            pdf.moveDown(0.35);
        });
        if (f.texto) pdf.text(f.texto);
        return;
    }

    const SECTIONS = {
        relatorio: [['historia', 'História'], ['exame', 'Exame físico'], ['diagnostico', 'Diagnóstico / Hipótese'], ['cid', 'CID'], ['tratamento', 'Tratamento'], ['prognostico', 'Prognóstico'], ['justificativa', 'Justificativa']],
        laudo: [['historia', 'História'], ['exame', 'Exame'], ['diagnostico', 'Diagnóstico'], ['cid', 'CID'], ['conclusao', 'Conclusão']],
        sumario_alta: [['resumo', 'Resumo da internação'], ['diagnostico', 'Diagnóstico'], ['procedimentos', 'Procedimentos realizados'], ['medicacoes', 'Medicações na alta'], ['orientacoes', 'Orientações'], ['cid', 'CID']],
        internacao: [['justificativa', 'Justificativa clínica'], ['setor', 'Setor de destino'], ['carater', 'Caráter'], ['cid', 'CID']]
    };
    const secs = SECTIONS[type] || [['texto', 'Conteúdo']];
    let rendered = false;
    secs.forEach(([k, label]) => { if (f[k]) { para(label, f[k]); rendered = true; } });
    if (!rendered && f.texto) pdf.text(f.texto);
}

function renderFooter(pdf, { doc, qrBuf, page, total }) {
    const y = pdf.page.height - 45;
    // O rodapé fica abaixo da margem inferior. Sem zerar a margem, o pdfkit abre uma
    // página em branco a cada linha escrita ali (um documento de 1 via saía com 3 páginas).
    const savedBottom = pdf.page.margins.bottom;
    pdf.page.margins.bottom = 0;
    pdf.font('Helvetica').fontSize(7).fillColor('#666');
    pdf.text('Sistema de demonstração • ' + (doc.seqLabel || '') + ' • Hash: ' + String(doc.hash || '').slice(0, 16), LEFT, y, { width: 380, lineBreak: false });
    pdf.text('Página ' + page + ' de ' + total, 380, y + 9, { width: 110, align: 'right', lineBreak: false });
    if (qrBuf) { try { pdf.image(qrBuf, 505, y - 10, { width: 36 }); } catch (e) { /* ignore */ } }
    pdf.page.margins.bottom = savedBottom;
    pdf.fillColor('#000');
}

module.exports = { buildDocumentPdf, documentStamp, professionalFor };
