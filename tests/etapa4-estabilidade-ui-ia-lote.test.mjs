import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import { mods } from 'ncm:libs';
import { notificarEmpresaAtivaChanged } from '../lib/hooks/useEmpresaAtiva.ts';
import { reconciliarOperacaoEUfs } from '../lib/fiscal/operacao-uf.ts';
import { classificarErroProvedorIA, montarRespostaIndisponibilidadeIA } from '../lib/ai/erro-ia.ts';
import { POST as classificarIaPOST } from '../app/api/classificar-ia/route.ts';
import { POST as codificarErpIaPOST } from '../app/api/codificar-erp-ia/route.ts';
import { POST as relatorioErpPOST } from '../app/api/parametrizacao-relatorio/route.ts';

globalThis.fetch = async (u) => {
  let url = String(u);
  if (url.startsWith('http://127.0.0.1:11434')) {
    throw new Error('ECONNREFUSED 127.0.0.1:11434');
  }
  if (url.includes('?v=')) url = url.split('?v=')[0];
  const rel = url.replace(/^\//, '');
  const t = await fs.readFile(`${process.cwd()}/public/${rel}`, 'utf8');
  return { ok: true, status: 200, json: async () => JSON.parse(t) };
};

const ds = await mods.data.loadDataset();
await ds.pronto;
const { gerarParametrizacaoErpResumida, exportarLoteErpCSV, construirPayloadRelatorioErpLote } =
  mods['lote-erp'];

console.log('──────── tests/etapa4-estabilidade-ui-ia-lote.test.mjs ────────');

// 1. Item 1: Notificação assíncrona fora do render (CadastroEmpresas -> useEmpresaAtiva -> Home)
{
  const prevWindow = globalThis.window;
  const eventos = [];
  globalThis.window = {
    dispatchEvent: (ev) => {
      eventos.push(ev);
      return true;
    },
  };
  globalThis.CustomEvent = class MockCustomEvent {
    constructor(type, init) {
      this.type = type;
      this.detail = init?.detail;
    }
  };

  try {
    notificarEmpresaAtivaChanged({ id: 'emp-teste', razaoSocial: 'Empresa Teste' });
    assert.equal(
      eventos.length,
      0,
      'empresa_ativa_changed NÃO deve ser disparado sincronamente durante atualização/render'
    );
    await new Promise((r) => setTimeout(r, 10));
    assert.equal(eventos.length, 1, 'empresa_ativa_changed deve disparar assincronamente fora do render');
    assert.equal(eventos[0].type, 'empresa_ativa_changed');
    assert.equal(eventos[0].detail.id, 'emp-teste');
  } finally {
    globalThis.window = prevWindow;
  }

  const cadastroSrc = await fs.readFile('components/CadastroEmpresas.tsx', 'utf8');
  assert.ok(
    !/setEmpresaAtivaId\(\s*\([^)]*\)\s*=>[\s\S]{0,400}dispatchEvent/.test(cadastroSrc),
    'CadastroEmpresas.tsx não pode chamar dispatchEvent dentro de functional updater de setState'
  );
  console.log('OK  Item 1: notificarEmpresaAtivaChanged assíncrono e CadastroEmpresas sem side-effect em updater');
}

// 2. Item 2: Coerência Operação × UF origem / UF destino em Classificar
{
  const classificarSrc = await fs.readFile('components/Classificar.tsx', 'utf8');
  assert.ok(
    classificarSrc.includes("useState('PR')") && classificarSrc.includes("const [ufD, setUfD] = useState('PR')"),
    'Estado inicial em Classificar.tsx deve iniciar coerente com interna + PR/PR'
  );

  // Trocar interestadual (PR -> SP) para interna -> UF destino vira PR
  let estado = reconciliarOperacaoEUfs(
    { operacao: 'interestadual', ufOrigem: 'PR', ufDestino: 'SP' },
    { tipo: 'operacao', operacao: 'interna' }
  );
  assert.deepEqual(
    { operacao: estado.operacao, ufOrigem: estado.ufOrigem, ufDestino: estado.ufDestino },
    { operacao: 'interna', ufOrigem: 'PR', ufDestino: 'PR' }
  );

  // Voltar para interestadual -> restaura SP
  estado = reconciliarOperacaoEUfs(estado, { tipo: 'operacao', operacao: 'interestadual' });
  assert.equal(estado.operacao, 'interestadual');
  assert.equal(estado.ufDestino, 'SP');

  // Em venda interna, editar UF origem para SC atualiza UF destino para SC
  estado = reconciliarOperacaoEUfs(
    { operacao: 'interna', ufOrigem: 'PR', ufDestino: 'PR' },
    { tipo: 'ufOrigem', ufOrigem: 'SC' }
  );
  assert.equal(estado.ufDestino, 'SC');

  // Em venda interna SC/SC, usuário digita RS no destino -> não trava e promove para interestadual
  estado = reconciliarOperacaoEUfs(estado, { tipo: 'ufDestino', ufDestino: 'RS' });
  assert.equal(estado.operacao, 'interestadual');
  assert.equal(estado.ufDestino, 'RS');

  // Usuário digita SC de volta no destino -> retorna para interna
  estado = reconciliarOperacaoEUfs(estado, { tipo: 'ufDestino', ufDestino: 'SC' });
  assert.equal(estado.operacao, 'interna');
  assert.equal(estado.ufDestino, 'SC');

  // Importação/Exportação mantêm UFs livres
  estado = reconciliarOperacaoEUfs(
    { operacao: 'importacao', ufOrigem: 'SP', ufDestino: 'PR' },
    { tipo: 'ufDestino', ufDestino: 'PR' }
  );
  assert.equal(estado.operacao, 'importacao');
  assert.equal(estado.ufOrigem, 'SP');
  assert.equal(estado.ufDestino, 'PR');

  // Sincronização com empresa ativa em venda interna
  estado = reconciliarOperacaoEUfs(
    { operacao: 'interna', ufOrigem: 'PR', ufDestino: 'PR' },
    { tipo: 'syncEmpresa', ufEmpresa: 'RJ' }
  );
  assert.equal(estado.ufOrigem, 'RJ');
  assert.equal(estado.ufDestino, 'RJ');

  console.log('OK  Item 2: reconciliarOperacaoEUfs consistente em todas as transições sem bloquear edições');
}

// 3. Item 3: Lote CSV/ERP — CST_IBS_CBS/CCLASSTRIB, NCM formatado da IA e Relatório Resumido ERP
{
  const linhaCafe = gerarParametrizacaoErpResumida(
    {
      codigo: 'CAFE-1',
      descricao: 'Café torrado em grãos',
      ncm: '09012100',
      confiancaNcmPct: 95,
      origemNcm: 'MOTOR',
    },
    { regimeSaida: 'presumido', ufOrigem: 'PR', ufDestino: 'PR', finalidadeSaida: 'revenda', anoCalendario: 2026 },
    ds
  );
  assert.equal(linhaCafe.cstIbsCbs, '200', 'CST oficial da Cesta Básica deve ser 200 (3 dígitos)');
  assert.equal(linhaCafe.cClassTrib, '200003');

  const linhaPendente = gerarParametrizacaoErpResumida(
    {
      codigo: 'CAM-1',
      descricao: 'Camiseta algodão masculina',
      ncm: '61091000',
      confiancaNcmPct: 92,
      origemNcm: 'MOTOR',
    },
    { regimeSaida: 'presumido', ufOrigem: 'PR', ufDestino: 'PR', finalidadeSaida: 'revenda', anoCalendario: 2026 },
    ds
  );
  assert.equal(linhaPendente.cClassTrib, '', 'DEP-6 preservado: sem fallback silencioso 000001');
  assert.equal(linhaPendente.enquadramentoPendente, true);

  const csv = exportarLoteErpCSV([linhaCafe, linhaPendente]);
  assert.ok(csv.includes(';200;200003;'), 'CSV deve exportar CST_IBS_CBS=200 e CCLASSTRIB=200003');
  assert.ok(
    csv.includes(';A_CONFIRMAR;A_CONFIRMAR;'),
    'CSV deve sinalizar A_CONFIRMAR nas colunas IBS/CBS quando pendente (nunca vazio mudo)'
  );

  const payload = construirPayloadRelatorioErpLote(
    [linhaCafe, linhaPendente],
    { regimeSaida: 'presumido', ufOrigem: 'PR', ufDestino: 'PR', finalidadeSaida: 'revenda', anoCalendario: 2026 },
    { razaoSocial: 'Cliente Lote Ltda', cnpj: '12345678000195' }
  );
  assert.equal(payload.itens.length, 2);
  assert.equal(payload.itens[0].cClassTrib, '200003');
  assert.equal(payload.itens[1].cClassTrib, 'A CONFIRMAR');

  const resRel = await relatorioErpPOST(
    new Request('http://localhost:3000/api/parametrizacao-relatorio', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        payload,
        mode: 'resumido',
        format: 'txt',
        asAttachment: false,
        permitirSimulacaoHardcoded: true,
      }),
    })
  );
  assert.equal(resRel.status, 200);
  const relJson = await resRel.json();
  assert.equal(relJson.mode, 'resumido');
  assert.ok(relJson.content.includes('CAFE-1'));

  const loteSrc = await fs.readFile('components/Lote.tsx', 'utf8');
  assert.ok(
    loteSrc.includes("String(data?.ncm || '').replace(/\\D/g, '')") &&
      loteSrc.includes('/api/parametrizacao-relatorio') &&
      loteSrc.includes('RTC_HARDCODED_BLOQUEADO'),
    'Lote.tsx deve normalizar NCM retornado com pontos, propagar erros e oferecer Relatório Resumido ERP com governança 503'
  );
  console.log('OK  Item 3: CSV (200/200003 e A_CONFIRMAR), normalização NCM IA e Relatório Resumido ERP');
}

// 4. Item 4: Resiliência de erro IA (403 PERMISSION_DENIED + Ollama offline) sem HTTP 500 opaco
{
  const c403 = classificarErroProvedorIA(new Error('403 PERMISSION_DENIED: caller does not have permission'), 'Gemini Cloud');
  assert.equal(c403.codigo, 'AI_AUTH_BILLING_ERROR');
  assert.equal(c403.statusHttp, 503);

  const c429 = classificarErroProvedorIA({ status: 429, message: 'RESOURCE_EXHAUSTED quota' }, 'Gemini Cloud');
  assert.equal(c429.codigo, 'AI_QUOTA_EXCEEDED');

  const respIndisp = montarRespostaIndisponibilidadeIA({
    erroCloud: new Error('403 PERMISSION_DENIED billing disabled'),
    ollamaOnline: false,
    temChaveCloud: true,
    modoSoberano: false,
    contexto: 'a codificação ERP',
  });
  assert.equal(respIndisp.status, 503);
  assert.equal(respIndisp.body.codigo, 'AI_AUTH_BILLING_ERROR');
  assert.equal(respIndisp.body.resultadoDeterministicoPreservado, true);
  assert.ok(respIndisp.body.error.includes('403') && respIndisp.body.error.includes('Ollama local'));

  const oldKey = process.env.GEMINI_API_KEY;
  const oldGoogleKey = process.env.GOOGLE_API_KEY;
  const oldSov = process.env.AI_SOVEREIGNTY_MODE;
  delete process.env.GEMINI_API_KEY;
  delete process.env.GOOGLE_API_KEY;
  process.env.AI_SOVEREIGNTY_MODE = 'local_first';

  try {
    const rClass = await classificarIaPOST(
      new Request('http://localhost:3000/api/classificar-ia', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ descricao: 'Parafuso sextavado aço inox' }),
      })
    );
    assert.equal(rClass.status, 503, '/api/classificar-ia offline deve retornar HTTP 503 estruturado');
    const jClass = await rClass.json();
    assert.equal(jClass.resultadoDeterministicoPreservado, true);
    assert.ok(jClass.error.includes('Ollama') && jClass.codigo);

    const rErp = await codificarErpIaPOST(
      new Request('http://localhost:3000/api/codificar-erp-ia', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          itens: [{ codigo: 'AUTO-1', descricao: 'Peça diversa', ncm: '87082990', regimeSaida: 'presumido' }],
        }),
      })
    );
    assert.equal(rErp.status, 503, '/api/codificar-erp-ia sem provedores deve retornar HTTP 503 (nunca 500)');
    const jErp = await rErp.json();
    assert.equal(jErp.resultadoDeterministicoPreservado, true);
    assert.ok(jErp.error.includes('Ollama') && jErp.codigo);
  } finally {
    if (oldKey !== undefined) process.env.GEMINI_API_KEY = oldKey;
    else delete process.env.GEMINI_API_KEY;
    if (oldGoogleKey !== undefined) process.env.GOOGLE_API_KEY = oldGoogleKey;
    else delete process.env.GOOGLE_API_KEY;
    if (oldSov !== undefined) process.env.AI_SOVEREIGNTY_MODE = oldSov;
    else delete process.env.AI_SOVEREIGNTY_MODE;
  }

  console.log('OK  Item 4: Resiliência de erro IA (403/429/offline -> HTTP 503 estruturado)');
}

console.log('\nSUÍTE ETAPA 4 COMPLETA ✓');
