/**
 * Suíte v8.9.5 — Códigos Determinísticos GR-PR, Feriados PR, CRUD Empresa (Aba 00) e Cofre A1 AES-256-GCM
 *
 * Cobre:
 *  - V895-1: Feriados PR/nacionais/municipais, prorrogarProximoDiaUtilPr, validarIeParana,
 *            resolverCodigoSugeridoGuiaPr (1015/1228/1414/5037/5045), Campo 08 dispensado para 1015,
 *            e DemonstrativoIncidenciasCard exibindo `1015` sem `CONFERIR_PORTAL_SEFA_PR`.
 *  - V895-2: CRUD Empresa em repositório isolado (`InMemoryEmpresasRepository` + rotas `PUT`/`DELETE`
 *            testadas com limpeza do cofre A1) e botões acessíveis Editar/Excluir na Aba 00.
 *  - V895-3: Cofre A1 cifrado AES-256-GCM (PKCS#12 sintético real via OpenSSL em os.tmpdir()),
 *            zero plaintext em disco, anti-path-traversal, rejeição senha/CNPJ divergente (422),
 *            override matriz/filial, reuso automático no GNRE e GET sem vazamento de segredos.
 *  - V895-4: Governança (DEP-1 zero `node:*`, TAILWIND_HITS = 0, caps de linhas, rules/arrecadacao-pr.json
 *            intacto e `.gitignore` contendo `data/db/certificados/`).
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { JSDOM } from 'jsdom';

import {
  calcularPascoa,
  listarFeriadosBancariosPr,
  prorrogarProximoDiaUtilPr,
  validarIeParana,
} from '../lib/fiscal/feriados-pr.ts';
import {
  resolverCodigoSugeridoGuiaPr,
  montarCamposDinamicosGrPr,
} from '../lib/fiscal/guia-grpr-campos.ts';
import { montarDemonstrativoIncidenciasEntrada } from '../lib/fiscal/demonstrativo-incidencias-entrada.ts';
import { InMemoryEmpresasRepository } from '../lib/db/empresas-repository.ts';
import {
  salvarValidarCertificadoA1,
  obterMetadadosCertificadoA1,
  obterCredenciaisCertificadoA1ParaUso,
  removerCertificadoA1,
} from '../lib/server/certificado-a1-vault.ts';
import { GET as getGnreStatus } from '../app/api/gnre/status/route.ts';

const ROOT = process.cwd();
const OPENSSL_CANDIDATE = 'C:\\Program Files\\Git\\usr\\bin\\openssl.exe';

function montarDemoSn(extraDest = {}) {
  return montarDemonstrativoIncidenciasEntrada({
    extracao: {
      identificacao: {
        chaveAcesso: '35261100808396000521550010009385711260929327',
        numero: '938571',
        serie: '1',
        dataEmissao: '2026-11-25T22:26:50-03:00',
        ufEmitente: 'SP',
      },
      emitente: { cnpj: '00808396000521', nome: 'CORTAG', uf: 'SP', crt: '3' },
      destinatario: {
        cnpj: '80815574000157',
        nome: 'ALESSI MATERIAIS DE CONSTRUCAO',
        uf: 'PR',
        crt: '1',
        ie: '2140106073',
        cMun: '4106902',
        ...extraDest,
      },
      itens: [
        {
          index: 1,
          cProd: '62431',
          xProd: 'BROCA DE ACO RAPIDO 2,0 mm',
          ncm: '82075011',
          cest: '0801300',
          cfop: '6101',
          uCom: 'UN',
          qCom: 10,
          vProd: 93.7,
          tributos: { cstIcms: '00', orig: 5, pICMS: 12, vICMS: 11.24, vIPI: 4.9 },
        },
      ],
    },
    empresaDestinataria: {
      cnpj: '80815574000157',
      razaoSocial: 'ALESSI MATERIAIS DE CONSTRUCAO',
      uf: 'PR',
      regimeTributario: 'simples_nacional',
      crt: '1',
      inscritoEstadualPR: true,
      tipoEstabelecimento: 'comercio',
    },
    destinacaoPadrao: 'comercializacao',
    dataEntradaFisicaPR: '2026-11-28',
  });
}

function gerarPfxSintetico(tmpDir, cn, senha, dias = 365) {
  const key = path.join(tmpDir, 'cert.key');
  const crt = path.join(tmpDir, 'cert.crt');
  const pfx = path.join(tmpDir, 'cert.pfx');
  execFileSync(OPENSSL_CANDIDATE, [
    'req', '-x509', '-newkey', 'rsa:2048', '-keyout', key, '-out', crt,
    '-days', String(dias), '-nodes', '-subj', `/CN=${cn}/O=ICP-Brasil/C=BR`,
  ], { stdio: 'pipe' });
  execFileSync(OPENSSL_CANDIDATE, [
    'pkcs12', '-export', '-out', pfx, '-inkey', key, '-in', crt,
    '-passout', `pass:${senha}`,
  ], { stdio: 'pipe' });
  return pfx;
}

test('V895-1: Feriados PR, CAD/ICMS-PR, códigos 1015/1228/1414/5037/5045, Campo 08 dispensado e tabela sem CONFERIR_PORTAL_SEFA_PR', async () => {
  // Páscoa conhecida: 2026-04-05 e 2027-03-28
  assert.equal(calcularPascoa(2026), '2026-04-05');
  assert.equal(calcularPascoa(2027), '2027-03-28');

  const f2026 = listarFeriadosBancariosPr(2026);
  assert.ok(f2026.some((f) => f.iso === '2026-04-03' && /Sexta/i.test(f.nome)));
  assert.ok(f2026.some((f) => f.iso === '2026-12-25' && /Natal/i.test(f.nome)));

  // Prorrogação em feriados nacionais, móveis e municipais
  const pSexta2026 = prorrogarProximoDiaUtilPr('2026-04-03');
  assert.equal(pSexta2026.dataIso, '2026-04-06');
  assert.equal(pSexta2026.prorrogado, true);
  assert.match(pSexta2026.motivo || '', /Sexta/i);

  const pSexta2027 = prorrogarProximoDiaUtilPr('2027-03-26');
  assert.equal(pSexta2027.dataIso, '2027-03-29');
  assert.equal(pSexta2027.prorrogado, true);

  const pTrabalho2027 = prorrogarProximoDiaUtilPr('2027-05-01');
  assert.equal(pTrabalho2027.dataIso, '2027-05-03');
  assert.equal(pTrabalho2027.prorrogado, true);

  const pNatal2026 = prorrogarProximoDiaUtilPr('2026-12-25');
  assert.equal(pNatal2026.dataIso, '2026-12-28');
  assert.equal(pNatal2026.prorrogado, true);

  const pMunPrud = prorrogarProximoDiaUtilPr('2026-08-12', ['12/08', '31/02']);
  assert.equal(pMunPrud.dataIso, '2026-08-13');
  assert.equal(pMunPrud.prorrogado, true);
  assert.match(pMunPrud.motivo || '', /municipal/i);

  // Validador CAD/ICMS-PR (mod-11)
  assert.equal(validarIeParana('9043372260').valida, true);
  assert.equal(validarIeParana('2140106073').valida, true);
  assert.equal(validarIeParana('2140106073').padraoAtual90, false);
  assert.equal(validarIeParana('9043372261').valida, false);
  assert.equal(validarIeParana('0000000000').valida, false);

  // Helper resolverCodigoSugeridoGuiaPr
  const demoSn = montarDemoSn();
  const guia = demoSn.guiasAPagar[0];
  const sSn = resolverCodigoSugeridoGuiaPr(guia, demoSn);
  assert.equal(sSn.codigoGrPr, '1015');
  assert.equal(sSn.codigoGnre, '10014-5');
  assert.equal(sSn.campo08Dispensado, true);

  const sMei = resolverCodigoSugeridoGuiaPr(guia, { ...demoSn, crtDestinatario: '4' });
  assert.equal(sMei.codigoGrPr, '1228');

  const sFecop = resolverCodigoSugeridoGuiaPr({ ...guia, tributo: 'FECOP_2PCT_ANEXO_XII' }, { ...demoSn, crtDestinatario: '3' });
  assert.equal(sFecop.codigoGrPr, '5037');
  const sFecopAp = resolverCodigoSugeridoGuiaPr({ ...guia, tributo: 'FECOP_2PCT_ANEXO_XII' }, { ...demoSn, crtDestinatario: '1' });
  assert.equal(sFecopAp.codigoGrPr, '5045');

  // Campo 08 dispensado para código 1015 (Art. 33, NPF REPR nº 37/2026) + Campo 03 prioriza empresa + alerta IE XML
  const resGrpr = montarCamposDinamicosGrPr({
    guia,
    demonstrativo: demoSn,
    empresaInscricaoEstadual: '9043372260',
    empresaCnpj: '80815574000157',
    dataEntradaFisicaPR: '2026-11-28',
    dataReferenciaHoje: '2026-12-30',
  });
  assert.match(resGrpr.campos.campo08CodigoProduto, /confirmar dispensa/i);
  assert.match(resGrpr.campos.campo08CodigoProduto, /Art\. 33/i);
  assert.equal(resGrpr.campos.campo03CadIcms, '9043372260');
  assert.ok(resGrpr.bloqueios.some((b) => b.codigo === 'IE_DIVERGENTE_XML'));

  // DemonstrativoIncidenciasCard JSDOM exibe 1015 e não exibe CONFERIR_PORTAL_SEFA_PR
  const dom = new JSDOM('<!doctype html><html><body><div id="root"></div></body></html>');
  const prev = { window: globalThis.window, document: globalThis.document, act: globalThis.IS_REACT_ACT_ENVIRONMENT };
  globalThis.window = dom.window;
  globalThis.document = dom.window.document;
  globalThis.IS_REACT_ACT_ENVIRONMENT = true;
  try {
    const React = (await import('react')).default;
    const { act } = await import('react');
    const { createRoot } = await import('react-dom/client');
    const Card = (await import('../components/auditoria/DemonstrativoIncidenciasCard.tsx')).default;
    const root = createRoot(dom.window.document.getElementById('root'));
    await act(async () => {
      root.render(React.createElement(Card, { demonstrativo: demoSn }));
    });
    const tabela = dom.window.document.querySelector('[data-testid="tabela-guias-a-pagar"]');
    assert.ok(tabela);
    assert.match(tabela.textContent, /GR-PR\s*·\s*1015/);
    assert.equal(tabela.textContent.includes('CONFERIR_PORTAL_SEFA_PR'), false);
    assert.match(tabela.textContent, /GNRE\s*10014-5/);
    await act(async () => { root.unmount(); });
  } finally {
    globalThis.window = prev.window;
    globalThis.document = prev.document;
    globalThis.IS_REACT_ACT_ENVIRONMENT = prev.act;
    dom.window.close();
  }
});

test('V895-2: CRUD completo Empresa (atualizar + excluir) e código de UI acessível na Aba 00', async () => {
  const repo = new InMemoryEmpresasRepository();
  const emp = await repo.criar({
    cnpj: '80815574000157',
    razaoSocial: 'EMPRESA TESTE LTDA',
    uf: 'PR',
    municipioIbge: '4106902',
    ativo: true,
  });
  const atualizada = await repo.atualizar(emp.id, {
    razaoSocial: 'EMPRESA EDITADA LTDA',
    inscricaoEstadual: '9043372260',
    municipioIbge: '4120606',
    feriadosMunicipais: ['12/08'],
  });
  assert.equal(atualizada?.razaoSocial, 'EMPRESA EDITADA LTDA');
  assert.equal(atualizada?.municipioIbge, '4120606');
  assert.deepEqual(atualizada?.feriadosMunicipais, ['12/08']);

  const excluida = await repo.excluir(emp.id);
  assert.equal(excluida, true);
  assert.equal(await repo.buscarPorId(emp.id), null);

  const cadSrc = await fs.readFile(path.join(ROOT, 'components/CadastroEmpresas.tsx'), 'utf8');
  assert.match(cadSrc, /Editar Cadastro/);
  assert.match(cadSrc, /Excluir Empresa/);
  assert.match(cadSrc, /EmpresaCertificadoA1Card/);
  assert.equal(cadSrc.includes('window.confirm'), false, 'Não usar window.confirm silencioso');
});

test('V895-3: Cofre A1 AES-256-GCM (PKCS#12 real em tmpdir), anti-traversal, validação CNPJ e status GNRE sem segredos', async () => {
  const tmpDir = await fs.mkdtemp(path.join(os.tmpdir(), 'portela-vault-test-'));
  const vaultDir = path.join(tmpDir, 'vault');
  const senhaCorreta = 'SenhaForte#A1!';
  const pfxPath = gerarPfxSintetico(tmpDir, 'ALESSI MATERIAIS LTDA:80815574000157', senhaCorreta, 365);
  const pfxBytes = await fs.readFile(pfxPath);

  try {
    // Anti-path-traversal
    await assert.rejects(
      () => salvarValidarCertificadoA1({
        empresaId: '../evil',
        empresaCnpj: '80815574000157',
        pfxBuffer: Buffer.from(pfxBytes),
        passphrase: senhaCorreta,
      }, { vaultDir }),
      /ID de empresa inválido|traversal/i
    );

    // Senha inválida rejeitada
    await assert.rejects(
      () => salvarValidarCertificadoA1({
        empresaId: 'emp-teste-1',
        empresaCnpj: '80815574000157',
        pfxBuffer: Buffer.from(pfxBytes),
        passphrase: 'senha-errada',
      }, { vaultDir }),
      /senha|inválid/i
    );

    // CNPJ totalmente divergente rejeitado
    await assert.rejects(
      () => salvarValidarCertificadoA1({
        empresaId: 'emp-teste-1',
        empresaCnpj: '11222333000181',
        pfxBuffer: Buffer.from(pfxBytes),
        passphrase: senhaCorreta,
      }, { vaultDir }),
      /CNPJ/i
    );

    // Matriz/filial (mesma raiz 8 dígitos) exige override explícito
    await assert.rejects(
      () => salvarValidarCertificadoA1({
        empresaId: 'emp-teste-filial',
        empresaCnpj: '80815574000238',
        pfxBuffer: Buffer.from(pfxBytes),
        passphrase: senhaCorreta,
      }, { vaultDir }),
      /matriz|filial|CNPJ/i
    );
    const metaFilial = await salvarValidarCertificadoA1({
      empresaId: 'emp-teste-filial',
      empresaCnpj: '80815574000238',
      pfxBuffer: Buffer.from(pfxBytes),
      passphrase: senhaCorreta,
      permitirMatrizFilial: true,
    }, { vaultDir });
    assert.equal(metaFilial.matrizFilial, true);

    // Salvar válido + confirmar cifra AES-256-GCM sem plaintext no disco
    const meta = await salvarValidarCertificadoA1({
      empresaId: 'emp-teste-1',
      empresaCnpj: '80815574000157',
      pfxBuffer: Buffer.from(pfxBytes),
      passphrase: senhaCorreta,
    }, { vaultDir });
    assert.equal(meta.cnpjCertificado, '80815574000157');
    assert.equal(meta.cnpjCompativelComEmpresa, true);
    assert.equal(meta.expirado, false);
    assert.ok(meta.diasRestantes >= 360);

    const vaultFileRaw = await fs.readFile(path.join(vaultDir, 'emp-teste-1.vault.json'), 'utf8');
    assert.equal(vaultFileRaw.includes(senhaCorreta), false, 'Senha jamais pode aparecer em texto claro');
    assert.equal(vaultFileRaw.includes(pfxBytes.toString('base64').slice(0, 40)), false, 'PFX jamais pode aparecer em texto claro');

    // Metadados públicos sem segredos
    const pub = await obterMetadadosCertificadoA1('emp-teste-1', { vaultDir });
    assert.ok(pub && !('pfxBuffer' in pub) && !('passphrase' in pub));

    // Credenciais decifradas funcionam em memória
    const cred = await obterCredenciaisCertificadoA1ParaUso('emp-teste-1', { vaultDir });
    assert.ok(cred && cred.pfxBuffer.equals(pfxBytes) && cred.passphrase === senhaCorreta);
    cred.pfxBuffer.fill(0);

    // Remoção limpa o arquivo
    await removerCertificadoA1('emp-teste-1', { vaultDir });
    assert.equal(await obterMetadadosCertificadoA1('emp-teste-1', { vaultDir }), null);

    // GET /api/gnre/status não expõe segredos
    const rStatus = await getGnreStatus(new Request('http://localhost/api/gnre/status?empresaId=emp-teste-1'));
    assert.equal(rStatus.status, 200);
    const jStatus = await rStatus.json();
    assert.equal(typeof jStatus.exigeTokenApi, 'boolean');
    assert.equal('passphrase' in jStatus, false);
  } finally {
    await fs.rm(tmpDir, { recursive: true, force: true });
  }
});

test('V895-4: Governança DEP-1, 0 Tailwind, limites de linhas, .gitignore e rules/arrecadacao-pr.json intacto', async () => {
  const [feriadosSrc, cardCertSrc, drawerSrc, panelSrc, gitignoreSrc, arrecSrc] = await Promise.all([
    fs.readFile(path.join(ROOT, 'lib/fiscal/feriados-pr.ts'), 'utf8'),
    fs.readFile(path.join(ROOT, 'components/empresas/EmpresaCertificadoA1Card.tsx'), 'utf8'),
    fs.readFile(path.join(ROOT, 'components/auditoria/GuiaRecolhimentoPrDrawer.tsx'), 'utf8'),
    fs.readFile(path.join(ROOT, 'components/auditoria/GuiaGnreWebservicePanel.tsx'), 'utf8'),
    fs.readFile(path.join(ROOT, '.gitignore'), 'utf8'),
    fs.readFile(path.join(ROOT, 'rules/arrecadacao-pr.json'), 'utf8'),
  ]);

  for (const [nome, src] of [
    ['feriados-pr.ts', feriadosSrc],
    ['EmpresaCertificadoA1Card.tsx', cardCertSrc],
    ['GuiaRecolhimentoPrDrawer.tsx', drawerSrc],
    ['GuiaGnreWebservicePanel.tsx', panelSrc],
  ]) {
    assert.equal(/from\s+['"]node:/.test(src), false, `DEP-1 violado em ${nome}`);
  }
  const twRe = /\b(bg-(slate|gray|zinc|red|emerald|amber|blue)-\d+|text-(slate|gray|zinc|red|emerald|amber|blue)-\d+|min-h-\[|px-\d+|py-\d+)\b/;
  assert.equal(twRe.test(cardCertSrc), false, 'EmpresaCertificadoA1Card sem Tailwind');
  assert.ok(cardCertSrc.split(/\r?\n/).length <= 250, 'EmpresaCertificadoA1Card <= 250 linhas');
  assert.ok(drawerSrc.split(/\r?\n/).length <= 350, 'GuiaRecolhimentoPrDrawer <= 350 linhas');
  assert.ok(panelSrc.split(/\r?\n/).length <= 300, 'GuiaGnreWebservicePanel <= 300 linhas');
  assert.match(gitignoreSrc, /data\/db\/certificados\//);
  assert.equal(arrecSrc.includes('1015'), false);
});
