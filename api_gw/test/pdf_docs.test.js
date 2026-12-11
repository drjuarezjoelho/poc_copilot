// Rodar: npm test  (dentro de api_gw)
// O que o PDF afirma sobre a assinatura, e de quem é o nome impresso.
const test = require('node:test');
const assert = require('node:assert/strict');
const { buildDocumentPdf, documentStamp, professionalFor } = require('../pdf_docs');

const autor = { id: 'u-a', name: 'Dr. A (teste)', crm: 'CRM-XX 0001', specialty: 'Ortopedia' };
const base = {
    id: 'doc1', seqLabel: 'ATE-2026-000001', type: 'atestado', typeLabel: 'Atestado Médico',
    patient_id: '1', fields: { dias: '2' }, vias: 1, createdAt: '2026-12-07T12:00:00.000Z',
    hash: 'abc', author: autor.name, authorInfo: autor, signature: null
};

test('rascunho: marca de rascunho, nunca "assinado"', () => {
    const s = documentStamp(base);
    assert.equal(s.state, 'draft');
    assert.match(s.watermark, /RASCUNHO/);
});

test('assinatura digital é sempre declarada como simulação sem validade', () => {
    const s = documentStamp({ ...base, signature: { mode: 'digital', provider: 'ICP-Brasil', signedAt: '2026-12-07T12:00:00.000Z' } });
    assert.equal(s.state, 'simulated');
    assert.match(s.watermark, /SIMULAÇÃO/);
    assert.match(s.signatureNote, /SIMULADA/);
    assert.match(s.signatureNote, /SEM VALIDADE/);
    assert.doesNotMatch(s.signatureNote, /Assinado digitalmente/i);
    assert.doesNotMatch(s.signatureNote, /ICP/);
});

test('modo manual: também sai marcado como demonstração sem validade', () => {
    const s = documentStamp({ ...base, signature: { mode: 'manual' } });
    assert.equal(s.state, 'manual');
    assert.match(s.watermark, /DEMONSTRAÇÃO/);
    assert.match(s.watermark, /SEM VALIDADE/);
    assert.match(s.signatureNote, /SEM VALIDADE/);
});

test('o profissional impresso é o signatário; sem assinatura, o autor', () => {
    assert.equal(professionalFor(base).name, autor.name);
    const signer = { id: 'u-a', name: 'Dr. A (teste)', crm: 'CRM-XX 0001', specialty: 'Ortopedia' };
    assert.deepEqual(professionalFor({ ...base, signature: { mode: 'manual', signer } }),
        { name: signer.name, crm: signer.crm, specialty: signer.specialty });
});

test('registro antigo, só com o nome do autor, ainda imprime o autor', () => {
    const p = professionalFor({ ...base, authorInfo: undefined, author: 'Dr. Antigo' });
    assert.deepEqual(p, { name: 'Dr. Antigo', crm: '', specialty: '' });
});

test('o PDF é gerado mesmo com item nulo na lista de medicamentos', async () => {
    const doc = { ...base, type: 'receituario_simples', typeLabel: 'Receituário', fields: { items: [null, { medicamento: 'Paracetamol' }] } };
    const buf = await buildDocumentPdf({ doc, patient: { name: 'Paciente fictício' }, clinic: { name: 'Teste' } });
    assert.equal(buf.subarray(0, 5).toString(), '%PDF-');
});

test('documento de 1 via tem 1 página; de 2 vias, 2 — sem página em branco', async () => {
    const pages = buf => (buf.toString('latin1').match(/\/Type \/Page\b/g) || []).length;
    const sim = { ...base, signature: { mode: 'digital', signedAt: '2026-12-07T12:00:00.000Z' } };
    const uma = await buildDocumentPdf({ doc: sim, patient: { name: 'Paciente fictício' }, clinic: { name: 'Teste' } });
    const duas = await buildDocumentPdf({ doc: { ...sim, vias: 2 }, patient: { name: 'Paciente fictício' }, clinic: { name: 'Teste' } });
    assert.equal(pages(uma), 1);
    assert.equal(pages(duas), 2);
});

test('nenhum estado do documento sai sem marca de água', () => {
    for (const signature of [null, { mode: 'manual' }, { mode: 'digital' }, { mode: 'qualquer' }]) {
        assert.match(documentStamp({ ...base, signature }).watermark, /SEM VALIDADE/);
    }
});
