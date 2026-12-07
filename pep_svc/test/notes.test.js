// Rodar: npm test  (dentro de pep_svc)
// Sobe o serviço numa porta efêmera, com diretório de dados temporário.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'pep-test-'));
process.env.PEP_DATA_DIR = tmp;
const app = require('../index');

let server;
let base;

test.before(async () => {
    await new Promise(resolve => { server = app.listen(0, '127.0.0.1', resolve); });
    base = `http://127.0.0.1:${server.address().port}/api`;
});

test.after(async () => {
    await new Promise(resolve => server.close(resolve));
    fs.rmSync(tmp, { recursive: true, force: true });
});

async function call(method, url, body) {
    const res = await fetch(base + url, {
        method,
        headers: { 'Content-Type': 'application/json' },
        body: body ? JSON.stringify(body) : undefined
    });
    return { status: res.status, body: await res.json() };
}

const soap = plan => ({ subjective: 'dor no joelho', objective: 'derrame +', assessment: 'gonartrose', plan });

// Paciente 1 do seed: alérgico a Penicilina. Paciente 2: alérgico a Dipirona.

test('salvar nota com alérgeno no plano grava alerta de regra, mesmo sem alerta vindo do cliente', async () => {
    const r = await call('POST', '/patients/2/notes', { structured: soap('Dipirona 1g 6/6h'), author: 'Dr. Teste', alerts: [] });
    assert.equal(r.status, 201);
    assert.equal(r.body.note.version, 1);
    assert.equal(r.body.note.ruleAlerts.length, 1);
    assert.equal(r.body.note.safety.allergyCheck, 'done');
});

test('salvar nota para paciente desconhecido marca alergia como NÃO verificada', async () => {
    const r = await call('POST', '/patients/naoexiste/notes', { structured: soap('Dipirona 1g'), author: 'Dr. Teste' });
    assert.equal(r.status, 201);
    assert.equal(r.body.note.safety.allergyCheck, 'not_done');
    assert.deepEqual(r.body.note.ruleAlerts, []);
});

test('editar preserva a versão anterior, registra quem editou e recalcula o alerta', async () => {
    const created = await call('POST', '/patients/1/notes', { structured: soap('Paracetamol 750mg'), author: 'Dr. A', alerts: ['alerta da IA'] });
    const id = created.body.note.id;
    assert.deepEqual(created.body.note.ruleAlerts, []);

    const edited = await call('PUT', `/patients/1/notes/${id}`, { structured: soap('Amoxicilina 500mg 8/8h'), author: 'Dr. B' });
    assert.equal(edited.status, 200);
    const n = edited.body.note;
    assert.equal(n.version, 2);
    assert.equal(n.updatedBy, 'Dr. B');
    assert.equal(n.author, 'Dr. A');
    assert.equal(n.ruleAlerts.length, 1, 'a edição introduziu o alérgeno e o alerta tem de aparecer');
    assert.equal(n.aiAlertsStale, true);
    assert.equal(n.history.length, 1);
    assert.equal(n.history[0].version, 1);
    assert.equal(n.history[0].author, 'Dr. A');
    assert.equal(n.history[0].structured.plan, 'Paracetamol 750mg');

    const again = await call('PUT', `/patients/1/notes/${id}`, { structured: soap('Paracetamol 500mg'), author: 'Dr. A' });
    assert.equal(again.body.note.version, 3);
    assert.equal(again.body.note.history.length, 2);
    assert.equal(again.body.note.history[1].author, 'Dr. B');
    assert.equal(again.body.note.history[1].structured.plan, 'Amoxicilina 500mg 8/8h');
    assert.deepEqual(again.body.note.ruleAlerts, [], 'removido o alérgeno, o alerta sai');
});

test('edição sem autor é recusada', async () => {
    const created = await call('POST', '/patients/1/notes', { structured: soap('Gelo local'), author: 'Dr. A' });
    const r = await call('PUT', `/patients/1/notes/${created.body.note.id}`, { structured: soap('Calor local') });
    assert.equal(r.status, 400);
});

test('edição sem mudança de conteúdo não cria versão', async () => {
    const created = await call('POST', '/patients/1/notes', { structured: soap('Gelo local'), author: 'Dr. A' });
    const r = await call('PUT', `/patients/1/notes/${created.body.note.id}`, { structured: soap('Gelo local'), author: 'Dr. B' });
    assert.equal(r.body.unchanged, true);
    assert.equal(r.body.note.version, 1);
    assert.equal(r.body.note.history.length, 0);
});

test('o histórico sobrevive à releitura do arquivo em disco', async () => {
    const onDisk = JSON.parse(fs.readFileSync(path.join(tmp, 'notes.json'), 'utf8'));
    const withHistory = onDisk['1'].find(n => n.version === 3);
    assert.ok(withHistory);
    assert.equal(withHistory.history.length, 2);
});

test('safety-check avulso (usado pelo copilot) responde com a mesma regra', async () => {
    const r = await call('POST', '/patients/1/safety-check', { text: 'Benzetacil 1.200.000 UI IM' });
    assert.equal(r.status, 200);
    assert.equal(r.body.ruleAlerts.length, 1);
    assert.equal(r.body.safety.allergyCheck, 'done');
});
