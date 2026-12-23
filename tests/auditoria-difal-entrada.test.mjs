/**
 * Suíte de Testes Automatizados: Integração do DIFAL, FECOP & Antecipação PR
 * na Auditoria de Entrada e Relatório Pericial (Sub-etapa 18.3)
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import { JSDOM } from 'jsdom';

import { auditarDifalNotaEntrada } from '../lib/engine/difal-pr.ts';
import { auditarDifalCompletoEntradaPR } from '../lib/fiscal/difal-pr.ts';
import { construirNotaFiscalAuditadaSessao } from '../lib/types/item-fiscal-auditado.ts';
import { converterSessaoAuditadaParaRelatorioCustos } from '../components/auditoria/AuditoriaBarraExportacao.tsx';
import { consolidarCustosEntradaCPC16, gerarRelatorioCustosDocumentoHtml } from '../lib/custos.ts';
import { montarPayloadRelatorioAuditoria } from '../components/AuditoriaEntrada.tsx';
import { POST } from '../app/api/auditoria-relatorio/route.ts';
import { resetRateLimitStore } from '../lib/rate-limit.ts';
import { sanitizarCfopEntradaContraDevolucaoIndevida } from '../lib/cfop-resolver.ts';

test('auditarDifalNotaEntrada: Apuração determinística em NF-e SP -> PR', () => {
  const extracaoSimulada = {
    identificacao: {
      numero: '12345',
      serie: '1',
      dataEmissao: '2026-11-15',
    },
    emitente: {
      uf: 'SP',
      nome: 'Fornecedor Paulista Ltda',
      cnpj: '11222333000144',
      crt: 3,
    },
    destinatario: {
      uf: 'PR',
      nome: 'Empresa Paranaense S/A',
      cnpj: '44333222000155',
    },
    itens: [
      {
        index: 1,
        cProd: 'PROD-001',
        xProd: 'Material de Limpeza e Escritório',
        ncm: '34029090',
        vProd: 1000.0,
        tributos: {
          orig: 0,
          pICMS: 12.0,
          vICMS: 120.0,
        },
      },
      {
        index: 2,
        cProd: 'PROD-002',
        xProd: 'Mercadoria para Revenda Geral',
        ncm: '84713012',
        vProd: 500.0,
        tributos: {
          orig: 0,
          pICMS: 12.0,
          vICMS: 60.0,
        },
      },
    ],
  };

  // 1. Execução padrão: Item 1 com destinação explícita de uso e consumo, Item 2 revenda
  const resultado = auditarDifalNotaEntrada(extracaoSimulada, {
    crtDestinatario: 3,
    destinacaoPadrao: 'comercializacao',
    destinacaoPorItem: {
      1: 'uso_consumo',
      2: 'comercializacao',
    },
  });

  assert.ok(resultado, 'Resultado da auditoria de entrada não pode ser nulo');
  assert.equal(resultado.resumoDifalNota.exigeRecolhimentoNaNota, true);
  assert.equal(resultado.resumoDifalNota.totalItensAnalisados, 2);
  assert.equal(resultado.resumoDifalNota.totalItensComDifal, 1);

  // Item 1: R$ 1.000,00, 12% vs 19,5% Base Dupla
  // Base Dupla: 1000 * 0.88 / 0.805 = 1093.17
  // Débito: 1093.17 * 0.195 - 120.00 = 93.17
  assert.equal(resultado.resumoDifalNota.totalDebitoDifal, 93.17);
  assert.equal(resultado.resumoDifalNota.totalGeralRecolher, 93.17);

  const diagItem1 = resultado.itensDiagnostico['1'];
  assert.ok(diagItem1, 'Diagnóstico do item 1 deve existir');
  assert.equal(diagItem1.sujeitoDifal, true);
  assert.equal(diagItem1.modalidade, 'DIFAL_USO_CONSUMO');
  assert.equal(diagItem1.modalidadeBase, 'base_dupla');
  assert.equal(diagItem1.baseCalculoDifal, 1093.17);
  assert.equal(diagItem1.valorDebitoDifal, 93.17);

  const diagItem2 = resultado.itensDiagnostico['2'];
  assert.ok(diagItem2, 'Diagnóstico do item 2 deve existir');
  assert.equal(diagItem2.sujeitoDifal, false);
  assert.equal(diagItem2.exigeRecolhimento, false);

  // 2. Override: Mudar Item 2 também para Ativo Imobilizado
  const resultadoOverride = auditarDifalNotaEntrada(extracaoSimulada, {
    crtDestinatario: 3,
    destinacaoPadrao: 'comercializacao',
    destinacaoPorItem: {
      1: 'uso_consumo',
      2: 'ativo_imobilizado',
    },
  });

  assert.equal(resultadoOverride.resumoDifalNota.totalItensComDifal, 2);
  // Item 2: 500 * 0.88 / 0.805 = 546.58 -> Débito: 546.58 * 0.195 - 60 = 46.58
  // Total: 93.17 + 46.58 = 139.75
  assert.equal(resultadoOverride.resumoDifalNota.totalDebitoDifal, 139.75);
  assert.equal(resultadoOverride.resumoDifalNota.totalGeralRecolher, 139.75);
});

test('auditarDifalNotaEntrada: Operação interna no Paraná dispensa DIFAL', () => {
  const extracaoInterna = {
    emitente: { uf: 'PR', crt: 3 },
    destinatario: { uf: 'PR' },
    itens: [
      {
        index: 1,
        ncm: '34029090',
        vProd: 1000.0,
      },
    ],
  };

  const resultado = auditarDifalNotaEntrada(extracaoInterna, {
    destinacaoPadrao: 'uso_consumo',
  });

  assert.equal(resultado.resumoDifalNota.exigeRecolhimentoNaNota, false);
  assert.equal(resultado.resumoDifalNota.totalDebitoDifal, 0);
  assert.equal(resultado.resumoDifalNota.totalGeralRecolher, 0);
});

test('POST /api/auditoria-relatorio: Renderiza seção de DIFAL no HTML com sanitização XSS', async () => {
  const XSS_PAYLOAD = '<script>alert("xss")</script>';

  const payload = {
    format: 'html',
    parecerTecnicoXml: 'Parecer técnico fiscal sem problemas.',
    parecerConformidade: 'Conformidade atestada.',
    itens: [
      {
        cProd: 'P01',
        xProd: `Mercadoria com injeção ${XSS_PAYLOAD}`,
        ncm: '34029090',
        destinacao: 'uso_consumo',
        diagnosticoDifal: {
          sujeitoDifal: true,
          modalidade: 'DIFAL_USO_CONSUMO',
          baseCalculoDifal: 1093.17,
          aliquotaOrigem: 12.0,
          aliquotaDestino: 19.5,
          valorDebitoDifal: 93.17,
          guiaRecolhimento: 'GR-PR',
        },
      },
    ],
    resumoDifalEntrada: {
      exigeRecolhimentoNaNota: true,
      totalDebitoDifal: 93.17,
      totalDebitoFecop: 0,
      totalAntecipacaoArt16: 0,
      totalGeralRecolher: 93.17,
      guiasNecessarias: ['GR-PR'],
      prazoPrincipal: 'Até o dia 12 do mês subsequente',
      obrigacoesAcessorias: ['Outros Débitos — Reg. E111'],
      alertasConsolidados: [`Alerta com injeção ${XSS_PAYLOAD}`],
    },
  };

  const req = new Request('http://localhost:3000/api/auditoria-relatorio', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(payload),
  });

  const res = await POST(req);
  assert.equal(res.status, 200);
  assert.equal(res.headers.get('content-type'), 'text/html; charset=utf-8');

  const html = await res.text();

  // 1. Cabeçalho institucional Portela
  assert.ok(
    html.includes('Portela Contabilidade') || html.includes('PORTELA'),
    'Deve conter cabeçalho institucional Portela'
  );

  // 2. Seção de DIFAL e valores
  assert.ok(
    html.includes('Apuração de DIFAL, FECOP') && html.includes('difal-section'),
    'Deve conter título da seção de DIFAL'
  );
  assert.ok(html.includes('93,17'), 'Deve conter o valor monetário formatado R$ 93,17');
  assert.ok(html.includes('GR-PR'), 'Deve conter a menção à guia GR-PR');

  // 3. Sanitização XSS: NUNCA deve conter tag de script crua
  assert.ok(!html.includes('<script>alert("xss")</script>'), 'Tag de script não pode sair sem sanitização');
  assert.ok(html.includes('&lt;script&gt;alert(&quot;xss&quot;)&lt;/script&gt;'), 'XSS deve estar escapado como entidade HTML');
});

function montarExtracaoNfe938571(overrides = {}) {
  const itensNacionais = Array.from({ length: 9 }, (_, idx) => ({
    index: idx + 1,
    cProd: `NAC-${String(idx + 1).padStart(2, '0')}`,
    xProd: `Produto Nacional ${idx + 1}`,
    ncm: '84713012',
    cfop: '6102',
    vProd: 100 + idx * 25,
    vFrete: 0,
    vSeg: 0,
    vOutro: 0,
    vDesc: 0,
    vIPI: 0,
    tributos: {
      orig: 0,
      cstIcms: '00',
      pICMS: 12,
      vICMS: Number(((100 + idx * 25) * 0.12).toFixed(2)),
      vICMSST: 0,
    },
  }));

  const item10ImportadoComCestSemSt = {
    index: 10,
    cProd: 'IMP-10',
    xProd: 'Item <script>alert("xss2")</script> Importado 4%',
    ncm: '84713012',
    cest: '0100100',
    cfop: '6102',
    vProd: 200,
    vFrete: 0,
    vSeg: 0,
    vOutro: 0,
    vDesc: 0,
    vIPI: 0,
    tributos: {
      orig: 1,
      cstIcms: '00',
      pICMS: 4,
      vICMS: 8,
      vICMSST: 0,
    },
  };

  const item11StRetida = {
    index: 11,
    cProd: '62152',
    xProd: 'Item 11 ST Retida na Origem',
    ncm: '84713012',
    cfop: '6403',
    vProd: 327.63,
    vFrete: 0,
    vSeg: 0,
    vOutro: 0,
    vDesc: 0,
    vIPI: 0,
    tributos: {
      orig: 1,
      cstIcms: '10',
      pICMS: 4,
      vICMS: 13.11,
      vICMSST: 134.92,
    },
  };

  const itensImportadosRestantes = Array.from({ length: 7 }, (_, idx) => ({
    index: 12 + idx,
    cProd: idx === 0 ? '=SUM(1+1)' : `IMP-${12 + idx}`,
    xProd: idx === 0 ? '\r=CMD("calc") Produto Importado 4%' : `Produto Importado 4% #${12 + idx}`,
    ncm: idx % 2 === 0 ? '85171300' : '84713012',
    cest: idx < 3 ? '2105301' : '',
    cfop: '6102',
    vProd: 150 + idx * 50,
    vFrete: 0,
    vSeg: 0,
    vOutro: 0,
    vDesc: 0,
    vIPI: 0,
    tributos: {
      orig: 1,
      cstIcms: '00',
      pICMS: 4,
      vICMS: Number(((150 + idx * 50) * 0.04).toFixed(2)),
      vICMSST: 0,
    },
  }));

  return {
    identificacao: {
      chaveAcesso: '35261100808396000521550010009385711260929327',
      numero: '938571',
      serie: '1',
      dataEmissao: '2026-11-18',
      ufEmitente: 'SP',
      ...(overrides.identificacao || {}),
    },
    emitente: {
      uf: 'SP',
      crt: 3,
      nome: 'Distribuidora Paulista Ltda',
      cnpj: '00808396000521',
      ...(overrides.emitente || {}),
    },
    destinatario: {
      uf: 'PR',
      crt: 1,
      nome: 'Comercio Paranaense ME',
      cnpj: '80815574000157',
      ...(overrides.destinatario || {}),
    },
    itens: overrides.itens || [
      ...itensNacionais,
      item10ImportadoComCestSemSt,
      item11StRetida,
      ...itensImportadosRestantes,
    ],
  };
}

test('NF-e 938571 (18 itens SP->PR, Simples Nacional, comercializacao): Art. 16 produto a produto, bloqueio ST CST 10, diferimento e Anexo IX', () => {
  const extracao = montarExtracaoNfe938571();

  // 1) Carga interna cheia (19,5% -> diferenca 15,5%)
  const resPadrao = auditarDifalCompletoEntradaPR(extracao, {
    ufDestino: 'PR',
    destinacaoPadrao: 'comercializacao',
    perfilContribuinte: 'simples_nacional',
    crtDestinatario: 1,
    inscritoEstadualPR: true,
    aplicarDiferimentoParcialArt16: false,
    incluirIbsCbsBcIcms: false,
  });

  assert.equal(resPadrao.demonstrativoDifalPR.itens.length, 18);

  // 9 nacionais 12% -> DISPENSADO
  for (let i = 1; i <= 9; i++) {
    const d = resPadrao.itensDiagnostico[String(i)];
    assert.ok(d);
    assert.equal(d.modalidade, 'DISPENSADO');
    assert.equal(d.valorTotalDebito, 0);
    assert.equal(d.valorAntecipacaoArt16, 0);
    assert.ok(d.motivoDispensa && d.motivoDispensa.length > 5);
  }

  // Item #11 (62152, CST 10, CFOP 6403, vICMSST=134.92, pICMS=4%, vProd=327.63) -> DISPENSADO (zero 50.78)
  const item11Diag = resPadrao.itensDiagnostico['62152'];
  assert.ok(item11Diag);
  assert.equal(item11Diag.modalidade, 'DISPENSADO');
  assert.equal(item11Diag.valorAntecipacaoArt16, 0);
  assert.equal(item11Diag.valorTotalDebito, 0);
  assert.notEqual(item11Diag.valorTotalDebito, 50.78);
  assert.match(item11Diag.motivoDispensa || '', /Art\. 16|ST|retid/i);

  // 8 importados 4% CST 00 (incluindo com <CEST> sem ST em PR) -> ANTECIPACAO_4_PCT_ART16
  const itensArt16 = resPadrao.demonstrativoDifalPR.itens.filter(
    (x) => x.modalidade === 'ANTECIPACAO_4_PCT_ART16'
  );
  assert.equal(itensArt16.length, 8);
  for (const it of itensArt16) {
    assert.equal(it.aliqInternaEfetiva, 19.5);
    assert.equal(it.valorDifalPrincipal, 0);
    assert.ok((it.valorAntecipacaoArt16 || 0) > 0);
    assert.ok(Array.isArray(it.memoriaCalculo) && it.memoriaCalculo.length >= 3);
  }

  // Item 10 (vProd = 200 * 15,5% = 31.00)
  const item10Diag = resPadrao.itensDiagnostico['IMP-10'];
  assert.equal(item10Diag.valorAntecipacaoArt16, 31);

  // Segregacao SSOT dos cards sem dupla contagem
  // Bases 4% (8 itens): 200 + 150 + 200 + 250 + 300 + 350 + 400 + 450 = 2300.00
  // Soma item a item a 15,5%: 31.00 + 23.25 + 31.00 + 38.75 + 46.50 + 54.25 + 62.00 + 69.75 = 356.50
  assert.equal(resPadrao.resumoDifalNota.totalDebitoDifal, 0);
  assert.equal(resPadrao.resumoDifalNota.totalDebitoFecop, 0);
  assert.equal(resPadrao.resumoDifalNota.totalAntecipacaoArt16, 356.5);
  assert.equal(resPadrao.resumoDifalNota.totalGeralRecolher, 356.5);
  assert.equal(resPadrao.demonstrativoDifalPR.somatorio.totalDifalPrincipal, 0);
  assert.equal(resPadrao.demonstrativoDifalPR.somatorio.totalAntecipacaoArt16, 356.5);
  assert.equal(resPadrao.demonstrativoDifalPR.somatorio.totalDifalGeral, 356.5);
  assert.equal(resPadrao.demonstrativoDifalPR.prazoRecolhimento.dataVencimentoFormatada, '03/01/2027');
  assert.match(resPadrao.demonstrativoDifalPR.prazoRecolhimento.guia, /DeSTDA|GR-PR/);

  // 2) Com diferimento parcial Art. 28 Anexo VIII / Consulta SEFA/PR 124/2016 (12% - 4% = 8%)
  const resDif = auditarDifalCompletoEntradaPR(extracao, {
    ufDestino: 'PR',
    destinacaoPadrao: 'comercializacao',
    perfilContribuinte: 'simples_nacional',
    crtDestinatario: 1,
    inscritoEstadualPR: true,
    aplicarDiferimentoParcialArt16: true,
    incluirIbsCbsBcIcms: false,
  });
  const itensArt16Dif = resDif.demonstrativoDifalPR.itens.filter(
    (x) => x.modalidade === 'ANTECIPACAO_4_PCT_ART16'
  );
  assert.equal(itensArt16Dif.length, 8);
  for (const it of itensArt16Dif) {
    assert.equal(it.aliqInternaEfetiva, 12);
    assert.equal(it.diferimentoParcialAplicado, true);
  }
  // 2300 * 8% = 184.00
  assert.equal(resDif.resumoDifalNota.totalAntecipacaoArt16, 184);
  assert.equal(resDif.resumoDifalNota.totalGeralRecolher, 184);
  assert.equal(resDif.demonstrativoDifalPR.somatorio.totalDifalGeral, 184);

  // 3) Remetente Simples Nacional (CRT 1) -> dispensado Art. 16 § 1º I
  const resEmitSn = auditarDifalCompletoEntradaPR(
    montarExtracaoNfe938571({ emitente: { uf: 'SP', crt: 1 } }),
    {
      ufDestino: 'PR',
      destinacaoPadrao: 'comercializacao',
      perfilContribuinte: 'simples_nacional',
      crtDestinatario: 1,
      inscritoEstadualPR: true,
    }
  );
  assert.equal(resEmitSn.resumoDifalNota.totalAntecipacaoArt16, 0);
  assert.equal(resEmitSn.resumoDifalNota.totalGeralRecolher, 0);

  // 4) Anexo IX PR sem retencao na origem (CST 00, vICMSST=0, pICMS=4, NCM 33030010) -> ICMS_ST_ENTRADA_ANEXO_IX, nao cumula com Art. 16
  const resAnexoIx = auditarDifalCompletoEntradaPR(
    {
      identificacao: {
        chaveAcesso: '35261100808396000521550010009385711260929327',
        dataEmissao: '2026-11-18',
        ufEmitente: 'SP',
      },
      emitente: { uf: 'SP', crt: 3 },
      destinatario: { uf: 'PR', crt: 1 },
      itens: [
        {
          index: 1,
          cProd: 'ANX9-1',
          xProd: 'Perfume Anexo IX 4% sem ST retida',
          ncm: '33030010',
          cfop: '6102',
          vProd: 500,
          tributos: {
            orig: 1,
            cstIcms: '00',
            pICMS: 4,
            vICMS: 20,
            vICMSST: 0,
          },
        },
      ],
    },
    {
      ufDestino: 'PR',
      destinacaoPadrao: 'comercializacao',
      perfilContribuinte: 'simples_nacional',
      crtDestinatario: 1,
      inscritoEstadualPR: true,
    }
  );
  assert.equal(resAnexoIx.itensDiagnostico['1'].modalidade, 'ICMS_ST_ENTRADA_ANEXO_IX');
  assert.equal(resAnexoIx.itensDiagnostico['1'].valorAntecipacaoArt16, 0);
});

test('Consulta SEFA/PR nº 48/2026 altera baseCalculo e Art. 16 em XML de 2026-11 quando flag ativa', () => {
  const extracao2026 = {
    identificacao: {
      chaveAcesso: '35261100808396000521550010009385711260929327',
      dataEmissao: '2026-11-18',
      ufEmitente: 'SP',
    },
    emitente: { uf: 'SP', crt: 3 },
    destinatario: { uf: 'PR', crt: 1 },
    itens: [
      {
        index: 1,
        cProd: 'IMP-4826',
        xProd: 'Equipamento Informatica 4%',
        ncm: '84713012',
        cfop: '6102',
        vProd: 1000,
        tributos: {
          orig: 1,
          cstIcms: '00',
          pICMS: 4,
          vICMS: 40,
          vIBS: 10,
          vCBS: 90,
          vIS: 0,
        },
      },
    ],
  };

  const semFlag = auditarDifalCompletoEntradaPR(extracao2026, {
    ufDestino: 'PR',
    destinacaoPadrao: 'comercializacao',
    perfilContribuinte: 'simples_nacional',
    crtDestinatario: 1,
    inscritoEstadualPR: true,
    aplicarDiferimentoParcialArt16: false,
    incluirIbsCbsBcIcms: false,
  });
  const comFlag = auditarDifalCompletoEntradaPR(extracao2026, {
    ufDestino: 'PR',
    destinacaoPadrao: 'comercializacao',
    perfilContribuinte: 'simples_nacional',
    crtDestinatario: 1,
    inscritoEstadualPR: true,
    aplicarDiferimentoParcialArt16: false,
    incluirIbsCbsBcIcms: true,
  });

  const diagSem = semFlag.itensDiagnostico['1'];
  const diagCom = comFlag.itensDiagnostico['1'];

  assert.equal(diagSem.baseCalculoOperacao, 1000);
  assert.equal(diagSem.parcelaIbsCbsBcIcms, 0);
  assert.equal(diagSem.valorAntecipacaoArt16, 155);

  assert.equal(diagCom.baseCalculoOperacao, 1100);
  assert.equal(diagCom.parcelaIbsCbsBcIcms, 100);
  assert.equal(diagCom.valorAntecipacaoArt16, 170.5);
  assert.match(diagCom.memoriaCalculo.join(' '), /48\/2026|IBS\/CBS/i);
});

test('POST /api/auditoria-relatorio (?format=html, txt, csv) via montarPayloadRelatorioAuditoria com 18 itens, memoria passo a passo, anti-XSS e anti-Formula Injection', async () => {
  resetRateLimitStore();
  const extracao = montarExtracaoNfe938571();
  const resultado = auditarDifalCompletoEntradaPR(extracao, {
    ufDestino: 'PR',
    destinacaoPadrao: 'comercializacao',
    perfilContribuinte: 'simples_nacional',
    crtDestinatario: 1,
    inscritoEstadualPR: true,
    aplicarDiferimentoParcialArt16: false,
    incluirIbsCbsBcIcms: false,
  });

  const payload = montarPayloadRelatorioAuditoria({
    auditResult: null,
    resultadoOrquestracao: null,
    extractedInvoice: extracao,
    notaAuditadaSessao: null,
    apuracaoDifalNota: {
      itensDiagnostico: resultado.itensDiagnostico,
      resumoDifalNota: resultado.resumoDifalNota,
    },
    demonstrativoDifalPR: resultado.demonstrativoDifalPR,
    parametrosEntradaPr: resultado.parametrosAplicados,
    destinacaoPorItem: {},
    destinacaoPadrao: 'comercializacao',
    regime: 'simples_nacional',
    finalidade: 'revenda',
    datasetSaneamento: null,
    format: 'html',
    permitirSimulacaoHardcoded: false,
  });

  // HTML
  const resHtml = await POST(
    new Request('http://localhost/api/auditoria-relatorio?format=html', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'x-forwarded-for': '127.0.0.10' },
      body: JSON.stringify({ ...payload, format: 'html' }),
    })
  );
  assert.equal(resHtml.status, 200);
  const html = await resHtml.text();
  assert.match(html, /difal-section/);
  assert.match(html, /<th[^>]*scope="col"/i);
  assert.match(html, /62152/);
  assert.match(html, /356,50/);
  assert.match(html, /DeSTDA|GR-PR/);
  assert.ok(!html.includes('<script>alert("xss2")</script>'), 'XSS no xProd nao pode sair cru');
  assert.ok(html.includes('&lt;script&gt;alert(&quot;xss2&quot;)&lt;/script&gt;'));

  // TXT
  const resTxt = await POST(
    new Request('http://localhost/api/auditoria-relatorio?format=txt', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'x-forwarded-for': '127.0.0.11' },
      body: JSON.stringify({ ...payload, format: 'txt' }),
    })
  );
  assert.equal(resTxt.status, 200);
  const txt = await resTxt.text();
  assert.match(txt, /62152/);
  assert.match(txt, /356,50/);
  assert.match(txt, /IMP-10/);
  assert.match(txt, /Art\. 16/i);

  // CSV
  const resCsv = await POST(
    new Request('http://localhost/api/auditoria-relatorio?format=csv', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'x-forwarded-for': '127.0.0.12' },
      body: JSON.stringify({ ...payload, format: 'csv' }),
    })
  );
  assert.equal(resCsv.status, 200);
  const csvBytes = new Uint8Array(await resCsv.arrayBuffer());
  assert.equal(csvBytes[0], 0xef, 'CSV deve iniciar com byte BOM 0xEF');
  assert.equal(csvBytes[1], 0xbb, 'CSV deve conter byte BOM 0xBB');
  assert.equal(csvBytes[2], 0xbf, 'CSV deve conter byte BOM 0xBF');
  const csv = Buffer.from(csvBytes).toString('utf8');
  assert.ok(csv.startsWith('\uFEFF'), 'CSV deve iniciar com UTF-8 BOM');
  assert.ok(csv.includes(';'), 'CSV deve usar delimitador ;');
  assert.ok(csv.includes("'=SUM(1+1)"), 'Formula CSV no codigo deve receber prefixo anti-injection');
  assert.ok(csv.includes("' =CMD(") || csv.includes("'=CMD("), 'Formula CSV com CR inicial na descricao deve receber prefixo anti-injection');
  assert.match(csv, /356,50/);
  const linhasItens = csv.split(/\r?\n/).filter((l) => /^"\d+";/.test(l));
  assert.equal(linhasItens.length, 18, 'CSV deve conter exatamente as 18 linhas de produto');
});

test('JSDOM AuditoriaDifalResumoCard: 4 cards segregados, scope="col", rodape fechado e Inspecionar memoria com 0 avisos act()', async () => {
  const extracao = montarExtracaoNfe938571();
  const resultado = auditarDifalCompletoEntradaPR(extracao, {
    ufDestino: 'PR',
    destinacaoPadrao: 'comercializacao',
    perfilContribuinte: 'simples_nacional',
    crtDestinatario: 1,
    inscritoEstadualPR: true,
    aplicarDiferimentoParcialArt16: false,
    incluirIbsCbsBcIcms: false,
  });

  const dom = new JSDOM('<!doctype html><html><body><div id="difal-jsdom-root"></div></body></html>', {
    url: 'http://localhost/',
    pretendToBeVisual: true,
  });
  const w = dom.window;
  const g = globalThis;
  const prevEnv = {
    window: g.window,
    document: g.document,
    navigator: g.navigator,
    IS_REACT_ACT_ENVIRONMENT: g.IS_REACT_ACT_ENVIRONMENT,
    consoleError: console.error,
  };
  const actWarnings = [];

  g.window = w;
  g.document = w.document;
  Object.defineProperty(g, 'navigator', { value: w.navigator, writable: true, configurable: true });
  for (const k of ['HTMLElement', 'HTMLButtonElement', 'Event', 'MouseEvent', 'Node', 'Text']) {
    if (w[k]) g[k] = w[k];
  }
  g.IS_REACT_ACT_ENVIRONMENT = true;
  console.error = (...args) => {
    const msg = args.map(String).join(' ');
    if (/\bact\(/i.test(msg) || /not wrapped in act/i.test(msg)) {
      actWarnings.push(msg);
    }
    prevEnv.consoleError(...args);
  };

  let root;
  try {
    const React = (await import('react')).default;
    const { act } = await import('react');
    const { createRoot } = await import('react-dom/client');
    const AuditoriaDifalResumoCard = (await import('../components/auditoria/AuditoriaDifalResumoCard.tsx')).default;

    const container = w.document.getElementById('difal-jsdom-root');
    root = createRoot(container);

    function Harness() {
      const [expandido, setExpandido] = React.useState(true);
      const [selecionado, setSelecionado] = React.useState(null);
      return React.createElement(AuditoriaDifalResumoCard, {
        apuracaoDifalNota: {
          resumoDifalNota: resultado.resumoDifalNota,
          itensDiagnostico: resultado.itensDiagnostico,
        },
        demonstrativoDifalPR: resultado.demonstrativoDifalPR,
        expandirDemonstrativoDifal: expandido,
        setExpandirDemonstrativoDifal: setExpandido,
        notasDifalSessao: [],
        somatorioConsolidadoNotas: undefined,
        itemDifalSelecionado: selecionado,
        setItemDifalSelecionado: setSelecionado,
        onExportarRelatorio: () => {},
        pdfLoading: false,
      });
    }

    await act(async () => {
      root.render(React.createElement(Harness));
    });

    const cardDifal = container.querySelector('[data-testid="card-difal-consumo-ativo"]');
    const cardArt16 = container.querySelector('[data-testid="card-antecipacao-art16"]');
    const cardTotal = container.querySelector('[data-testid="card-total-debito-estadual"]');
    const rodapeArt16 = container.querySelector('[data-testid="rodape-antec-art16"]');
    const rodapeTotal = container.querySelector('[data-testid="rodape-total-estadual"]');
    const tabela = container.querySelector('[data-testid="tabela-demonstrativo-difal-pr"]');

    assert.ok(cardDifal && cardArt16 && cardTotal && rodapeArt16 && rodapeTotal && tabela);
    assert.match(cardDifal.textContent || '', /0,00/);
    assert.match(cardArt16.textContent || '', /356,50/);
    assert.match(cardTotal.textContent || '', /356,50/);
    assert.match(rodapeArt16.textContent || '', /356,50/);
    assert.match(rodapeTotal.textContent || '', /356,50/);

    const ths = Array.from(tabela.querySelectorAll('thead th'));
    assert.ok(ths.length >= 10);
    for (const th of ths) {
      assert.equal(th.getAttribute('scope'), 'col', `<th> "${th.textContent}" deve ter scope="col"`);
    }

    // Clica em Inspecionar no item 10 (Art. 16)
    const botoesInspecionar = Array.from(tabela.querySelectorAll('button')).filter((b) =>
      /Inspecionar/i.test(b.textContent || '')
    );
    assert.equal(botoesInspecionar.length, 18);

    await act(async () => {
      botoesInspecionar[9].click();
    });

    const textoCompleto = container.textContent || '';
    assert.match(textoCompleto, /Mem[oó]ria|Base de C[aá]lculo|19,5%/i);
    assert.equal(actWarnings.length, 0, `Nao deve emitir avisos act(): ${actWarnings.join(' | ')}`);
  } finally {
    if (root) {
      const { act } = await import('react');
      await act(async () => {
        root.unmount();
      });
    }
    console.error = prevEnv.consoleError;
    g.window = prevEnv.window;
    g.document = prevEnv.document;
    Object.defineProperty(g, 'navigator', { value: prevEnv.navigator, writable: true, configurable: true });
    g.IS_REACT_ACT_ENVIRONMENT = prevEnv.IS_REACT_ACT_ENVIRONMENT;
    dom.window.close();
  }
});

// ─────────────────────────────────────────────────────────────────────────────
// BATERIA OFICIAL NF-e REAL 938571 (CORTAG SP CRT 3 -> ALESSI PR CRT 1, 18 itens)
// ─────────────────────────────────────────────────────────────────────────────
function montarExtracaoRealNfe938571(overrides = {}) {
  const base = {
    identificacao: {
      chaveAcesso: '35261100808396000521550010009385711260929327',
      numero: '938571',
      serie: '1',
      dataEmissao: '2026-11-25T22:26:50-03:00',
      naturezaOperacao: 'VENDA DE PRODUCAO',
      modelo: '55',
      tipoOperacao: '1',
      finNFe: '1',
      cUF: '35',
      ufEmitente: 'SP',
    },
    emitente: {
      cnpj: '00808396000521',
      nome: 'CORTAG INDUSTRIA E COMERCIO LTDA',
      nomeFantasia: 'CORTAG INDUSTRIA E COMERCIO LTDA - CG4',
      uf: 'SP',
      municipio: 'MOGI-MIRIM',
      crt: '3',
      regimeDescricao: 'Regime Normal',
      ie: '456188532115',
      regimeIbsCbsSimples: 'REGIME_NORMAL',
    },
    destinatario: {
      cnpj: '80815574000157',
      nome: 'ALTAIR JOSE ALESSI EIRELI',
      uf: 'PR',
      municipio: 'PRUDENTOPOLIS',
      ie: '2140106073',
    },
    resumoFinanceiro: {
      vProdTotal: 10777.67,
      vNF: 11278.18,
      vICMSTotal: 951.8,
      vICMSSTTotal: 134.92,
      vICMSDesonTotal: 0,
      vFCPTotal: 0,
      vFCPSTTotal: 0,
      vFCPSTRetTotal: 0,
      vIPITotal: 365.59,
      vPISTotal: 162.15,
      vCOFINSTotal: 746.78,
      vFreteTotal: 0,
      vSegTotal: 0,
      vDescTotal: 0,
      vOutroTotal: 0,
      vBCIBSCBSTotal: 8916.94,
      vIBSUFTotal: 8.93,
      vIBSMunTotal: 0,
      vIBSTotal: 8.93,
      vCBSTotal: 80.26,
    },
    itens: [
      { index: 1, cProd: '62431', xProd: 'BROCA DE ACO RAPIDO 2,0 mm', ncm: '82075011', cest: '0801300', cfop: '6101', uCom: 'UN', qCom: 10, vProd: 9.37, tributos: { cstIcms: '00', orig: 5, origemTabelaA: 5, vBC: 9.37, pICMS: 12, vICMS: 1.12, cstIpi: '50', pIPI: 5.2, vIPI: 0.49, cstPis: '01', pPIS: 1.65, vPIS: 0.14, cstCofins: '01', pCOFINS: 7.6, vCOFINS: 0.63, pIBSUF: 0.1, vIBSUF: 0.01, vIBS: 0.01, vIbs: 0.01, pCBS: 0.9, vCBS: 0.07, vCbs: 0.07 } },
      { index: 2, cProd: '62435', xProd: 'BROCA DE ACO RAPIDO 3,5 mm', ncm: '82075011', cest: '0801300', cfop: '6101', uCom: 'UN', qCom: 10, vProd: 14.34, tributos: { cstIcms: '00', orig: 5, origemTabelaA: 5, vBC: 14.34, pICMS: 12, vICMS: 1.72, cstIpi: '50', pIPI: 5.2, vIPI: 0.75, cstPis: '01', pPIS: 1.65, vPIS: 0.21, cstCofins: '01', pCOFINS: 7.6, vCOFINS: 0.96, pIBSUF: 0.1, vIBSUF: 0.01, vIBS: 0.01, vIbs: 0.01, pCBS: 0.9, vCBS: 0.1, vCbs: 0.1 } },
      { index: 3, cProd: '61538', xProd: 'CUNHA NIVELAMENTO SLIM', ncm: '39259090', cest: '1001700', cfop: '6101', uCom: 'UN', qCom: 120, vProd: 1592.72, tributos: { cstIcms: '00', orig: 0, origemTabelaA: 0, vBC: 1592.72, pICMS: 12, vICMS: 191.13, cstIpi: '50', pIPI: 3.25, vIPI: 51.76, cstPis: '01', pPIS: 1.65, vPIS: 23.13, cstCofins: '01', pCOFINS: 7.6, vCOFINS: 106.52, pIBSUF: 0.1, vIBSUF: 1.27, vIBS: 1.27, vIbs: 1.27, pCBS: 0.9, vCBS: 11.45, vCbs: 11.45 } },
      { index: 4, cProd: '61334', xProd: 'ESPACADOR NIVELADOR 1,0 mm ECO (AZUL) - CX 12 UN', ncm: '39259090', cest: '1001700', cfop: '6101', uCom: 'UN', qCom: 120, vProd: 759.08, tributos: { cstIcms: '00', orig: 0, origemTabelaA: 0, vBC: 759.08, pICMS: 12, vICMS: 91.09, cstIpi: '50', pIPI: 3.25, vIPI: 24.67, cstPis: '01', pPIS: 1.65, vPIS: 11.02, cstCofins: '01', pCOFINS: 7.6, vCOFINS: 50.77, pIBSUF: 0.1, vIBSUF: 0.61, vIBS: 0.61, vIbs: 0.61, pCBS: 0.9, vCBS: 5.46, vCbs: 5.46 } },
      { index: 5, cProd: '61534', xProd: 'ESPACADOR NIVELADOR SLIM 1,0 mm', ncm: '39259090', cest: '1001700', cfop: '6101', uCom: 'UN', qCom: 120, vProd: 740.27, tributos: { cstIcms: '00', orig: 0, origemTabelaA: 0, vBC: 740.27, pICMS: 12, vICMS: 88.83, cstIpi: '50', pIPI: 3.25, vIPI: 24.06, cstPis: '01', pPIS: 1.65, vPIS: 10.75, cstCofins: '01', pCOFINS: 7.6, vCOFINS: 49.51, pIBSUF: 0.1, vIBSUF: 0.59, vIBS: 0.59, vIbs: 0.59, pCBS: 0.9, vCBS: 5.32, vCbs: 5.32 } },
      { index: 6, cProd: '61535', xProd: 'ESPACADOR NIVELADOR SLIM 1,5 mm', ncm: '39259090', cest: '1001700', cfop: '6101', uCom: 'UN', qCom: 120, vProd: 740.27, tributos: { cstIcms: '00', orig: 0, origemTabelaA: 0, vBC: 740.27, pICMS: 12, vICMS: 88.83, cstIpi: '50', pIPI: 3.25, vIPI: 24.06, cstPis: '01', pPIS: 1.65, vPIS: 10.75, cstCofins: '01', pCOFINS: 7.6, vCOFINS: 49.51, pIBSUF: 0.1, vIBSUF: 0.59, vIBS: 0.59, vIbs: 0.59, pCBS: 0.9, vCBS: 5.32, vCbs: 5.32 } },
      { index: 7, cProd: '61536', xProd: 'ESPACADOR NIVELADOR SLIM 2,0 mm', ncm: '39259090', cest: '1001700', cfop: '6101', uCom: 'UN', qCom: 360, vProd: 2220.77, tributos: { cstIcms: '00', orig: 0, origemTabelaA: 0, vBC: 2220.77, pICMS: 12, vICMS: 266.5, cstIpi: '50', pIPI: 3.25, vIPI: 72.18, cstPis: '01', pPIS: 1.65, vPIS: 32.25, cstCofins: '01', pCOFINS: 7.6, vCOFINS: 148.52, pIBSUF: 0.1, vIBSUF: 1.77, vIBS: 1.77, vIbs: 1.77, pCBS: 0.9, vCBS: 15.96, vCbs: 15.96 } },
      { index: 8, cProd: '60753', xProd: 'LAMINA DE SERRA CIRCULAR P/ MADEIRA 24 DENTES o 185 mm', ncm: '82023100', cest: '0800700', cfop: '6102', uCom: 'UN', qCom: 20, vProd: 526.49, tributos: { cstIcms: '00', orig: 1, origemTabelaA: 1, vBC: 526.49, pICMS: 4, vICMS: 21.06, cstIpi: '50', pIPI: 5.2, vIPI: 27.38, cstPis: '01', pPIS: 1.65, vPIS: 8.34, cstCofins: '01', pCOFINS: 7.6, vCOFINS: 38.41, pIBSUF: 0.1, vIBSUF: 0.46, vIBS: 0.46, vIbs: 0.46, pCBS: 0.9, vCBS: 4.13, vCbs: 4.13 } },
      { index: 9, cProd: '63506', xProd: 'LIXADEIRA DE PAREDE E TETO 750W 220V C/ FITA LED - LPT750', ncm: '84672999', cest: '0801900', cfop: '6102', uCom: 'UN', qCom: 2, vProd: 1155.38, tributos: { cstIcms: '00', orig: 1, origemTabelaA: 1, vBC: 1155.38, pICMS: 4, vICMS: 46.22, cstIpi: '50', pIPI: 5.2, vIPI: 60.08, cstPis: '01', pPIS: 1.65, vPIS: 18.3, cstCofins: '01', pCOFINS: 7.6, vCOFINS: 84.3, pIBSUF: 0.1, vIBSUF: 1.01, vIBS: 1.01, vIbs: 1.01, pCBS: 0.9, vCBS: 9.06, vCbs: 9.06 } },
      { index: 10, cProd: '63103', xProd: 'PU 40 HIBRIDO CORTAG 360G (BRANCO)', ncm: '35061090', cfop: '6102', uCom: 'UN', qCom: 24, vProd: 228.72, tributos: { cstIcms: '00', orig: 0, origemTabelaA: 0, vBC: 228.72, pICMS: 12, vICMS: 27.45, cstIpi: '51', cstPis: '01', pPIS: 1.65, vPIS: 3.32, cstCofins: '01', pCOFINS: 7.6, vCOFINS: 15.3, pIBSUF: 0.1, vIBSUF: 0.18, vIBS: 0.18, vIbs: 0.18, pCBS: 0.9, vCBS: 1.64, vCbs: 1.64 } },
      { index: 11, cProd: '62152', xProd: 'SUPORTE DE POLIURETANO P/ DISCO POLIMENTO o100 mm ROSCA M14', ncm: '39269090', cest: '1002000', cfop: '6403', uCom: 'UN', qCom: 24, vProd: 327.63, tributos: { cstIcms: '10', orig: 1, origemTabelaA: 1, vBC: 327.63, pICMS: 4, vICMS: 13.11, vBCST: 759.13, pICMSST: 19.5, vICMSST: 134.92, pMVAST: 111.12, cstIpi: '50', pIPI: 9.75, vIPI: 31.94, cstPis: '01', pPIS: 1.65, vPIS: 5.19, cstCofins: '01', pCOFINS: 7.6, vCOFINS: 23.9, pIBSUF: 0.1, vIBSUF: 0.29, vIBS: 0.29, vIbs: 0.29, pCBS: 0.9, vCBS: 2.57, vCbs: 2.57 } },
      { index: 12, cProd: '63105', xProd: 'VEDA CALHA ACRILICO CORTAG 400G (CINZA)', ncm: '35069120', cfop: '6102', uCom: 'UN', qCom: 24, vProd: 203.04, tributos: { cstIcms: '00', orig: 0, origemTabelaA: 0, vBC: 203.04, pICMS: 12, vICMS: 24.36, cstIpi: '51', cstPis: '01', pPIS: 1.65, vPIS: 2.95, cstCofins: '01', pCOFINS: 7.6, vCOFINS: 13.58, pIBSUF: 0.1, vIBSUF: 0.16, vIBS: 0.16, vIbs: 0.16, pCBS: 0.9, vCBS: 1.46, vCbs: 1.46 } },
      { index: 13, cProd: '60863', xProd: 'DISCO DE CORTE DIAMANTADO TURBO PORCELANATO 110 mm', ncm: '68042119', cest: '0800300', cfop: '6102', uCom: 'UN', qCom: 50, vProd: 880.84, tributos: { cstIcms: '00', orig: 1, origemTabelaA: 1, vBC: 880.84, pICMS: 4, vICMS: 35.24, cstIpi: '51', cstPis: '01', pPIS: 1.65, vPIS: 13.95, cstCofins: '01', pCOFINS: 7.6, vCOFINS: 64.27, pIBSUF: 0.1, vIBSUF: 0.77, vIBS: 0.77, vIbs: 0.77, pCBS: 0.9, vCBS: 6.91, vCbs: 6.91 } },
      { index: 14, cProd: '60864', xProd: 'LAMINA DE SERRA CIRCULAR P/ MADEIRA 24 DENTES o 110 mm', ncm: '82023100', cest: '0800700', cfop: '6102', uCom: 'UN', qCom: 100, vProd: 855.75, tributos: { cstIcms: '00', orig: 1, origemTabelaA: 1, vBC: 855.75, pICMS: 4, vICMS: 34.23, cstIpi: '50', pIPI: 5.2, vIPI: 44.5, cstPis: '01', pPIS: 1.65, vPIS: 13.56, cstCofins: '01', pCOFINS: 7.6, vCOFINS: 62.44, pIBSUF: 0.1, vIBSUF: 0.75, vIBS: 0.75, vIbs: 0.75, pCBS: 0.9, vCBS: 6.71, vCbs: 6.71 } },
      { index: 15, cProd: '61825', xProd: 'DISCO DE CORTE INOX 115 mm x 1,0 mm x 22,22 mm', ncm: '68042211', cest: '0800300', cfop: '6102', uCom: 'UN', qCom: 500, vProd: 451.35, tributos: { cstIcms: '00', orig: 1, origemTabelaA: 1, vBC: 451.35, pICMS: 4, vICMS: 18.05, cstIpi: '51', cstPis: '01', pPIS: 1.65, vPIS: 7.15, cstCofins: '01', pCOFINS: 7.6, vCOFINS: 32.93, pIBSUF: 0.1, vIBSUF: 0.39, vIBS: 0.39, vIbs: 0.39, pCBS: 0.9, vCBS: 3.54, vCbs: 3.54 } },
      { index: 16, cProd: '62286', xProd: 'BROCA C/ PONTA DE METAL DURO P/ CONCRETO 4,0mm x 75 mm - PC', ncm: '82075011', cest: '0801300', cfop: '6102', uCom: 'UN', qCom: 10, vProd: 23.07, tributos: { cstIcms: '00', orig: 1, origemTabelaA: 1, vBC: 23.07, pICMS: 4, vICMS: 0.92, cstIpi: '50', pIPI: 5.2, vIPI: 1.2, cstPis: '01', pPIS: 1.65, vPIS: 0.37, cstCofins: '01', pCOFINS: 7.6, vCOFINS: 1.68, pIBSUF: 0.1, vIBSUF: 0.02, vIBS: 0.02, vIbs: 0.02, pCBS: 0.9, vCBS: 0.18, vCbs: 0.18 } },
      { index: 17, cProd: '62289', xProd: 'BROCA C/ PONTA DE METAL DURO P/ CONCRETO 6,5mm x 100mm - PC', ncm: '82075011', cest: '0801300', cfop: '6102', uCom: 'UN', qCom: 10, vProd: 30.81, tributos: { cstIcms: '00', orig: 1, origemTabelaA: 1, vBC: 30.81, pICMS: 4, vICMS: 1.23, cstIpi: '50', pIPI: 5.2, vIPI: 1.6, cstPis: '01', pPIS: 1.65, vPIS: 0.49, cstCofins: '01', pCOFINS: 7.6, vCOFINS: 2.25, pIBSUF: 0.1, vIBSUF: 0.03, vIBS: 0.03, vIbs: 0.03, pCBS: 0.9, vCBS: 0.24, vCbs: 0.24 } },
      { index: 18, cProd: '61912', xProd: 'BROCA DE ACO RAPIDO 3,0 mm - PACOTE C/ 10 UN', ncm: '82075011', cest: '0801300', cfop: '6102', uCom: 'UN', qCom: 20, vProd: 17.77, tributos: { cstIcms: '00', orig: 1, origemTabelaA: 1, vBC: 17.77, pICMS: 4, vICMS: 0.71, cstIpi: '50', pIPI: 5.2, vIPI: 0.92, cstPis: '01', pPIS: 1.65, vPIS: 0.28, cstCofins: '01', pCOFINS: 7.6, vCOFINS: 1.3, pIBSUF: 0.1, vIBSUF: 0.02, vIBS: 0.02, vIbs: 0.02, pCBS: 0.9, vCBS: 0.14, vCbs: 0.14 } },
    ],
  };

  return {
    ...base,
    ...overrides,
    identificacao: { ...base.identificacao, ...(overrides.identificacao || {}) },
    emitente: { ...base.emitente, ...(overrides.emitente || {}) },
    destinatario: { ...base.destinatario, ...(overrides.destinatario || {}) },
  };
}

test('NF-e Real 938571 (Padrão 2026 sem IBS/CBS na BC): 10/18 itens ICMS-ST Entrada Art. 11 = R$ 1.303,31, trava CEST (#3..#7), Protocolo 111/2026 e CMV CPC 16 = R$ 12.581,49', () => {
  const extracao = montarExtracaoRealNfe938571();

  // incluirIbsCbsBcIcms omitido propositalmente -> padrão 2026 (false)
  const res2026 = auditarDifalCompletoEntradaPR(extracao, {
    crtDestinatario: 1,
    inscritoEstadualPR: true,
    destinacaoPadrao: 'comercializacao',
  });

  assert.equal(res2026.demonstrativoDifalPR.parametrosAplicados.incluirIbsCbsBcIcms, false);
  assert.equal(res2026.demonstrativoDifalPR.itens.length, 18);

  const itensSt = res2026.demonstrativoDifalPR.itens.filter(
    (x) => x.modalidade === 'ICMS_ST_ENTRADA_ANEXO_IX'
  );
  assert.equal(itensSt.length, 10, '10 itens (#1,#2,#8,#9,#13..#18) devem estar em ICMS_ST_ENTRADA_ANEXO_IX');
  assert.equal(res2026.resumoDifalNota.qtdItensStEntradaArt11, 10);
  assert.equal(res2026.resumoDifalNota.totalIcmsStEntrada, 1303.31);
  assert.equal(res2026.resumoDifalNota.totalAntecipacaoArt16, 0);
  assert.equal(res2026.resumoDifalNota.totalDebitoDifal, 0);
  assert.equal(res2026.resumoDifalNota.totalGeralRecolher, 1303.31);
  assert.equal(res2026.demonstrativoDifalPR.somatorio.totalIcmsStEntrada, 1303.31);
  assert.equal(res2026.demonstrativoDifalPR.somatorio.totalDifalGeral, 1303.31);

  // Trava de binômio CEST XML (#3..#7: 39259090 com CEST 1001700 vs tabela 1001600)
  for (const cod of ['61538', '61334', '61534', '61535', '61536']) {
    const diag = res2026.itensDiagnostico[cod];
    assert.ok(diag);
    assert.equal(diag.modalidade, 'DISPENSADO');
    assert.equal(diag.valorIcmsStEntrada ?? 0, 0);
    assert.equal(diag.valorTotalDebito, 0);
    assert.match(diag.statusRotulo || '', /CEST fora do Anexo IX PR/i);
    assert.match(diag.motivoDispensa || '', /10\.?017\.?00/i);
    assert.match(diag.motivoDispensa || '', /10\.?016\.?00/i);
  }

  // Item #11 (62152, CST 10, CFOP 6403, vICMSST=134.92) já com ST retida -> DISPENSADO
  const diag11 = res2026.itensDiagnostico['62152'];
  assert.equal(diag11.modalidade, 'DISPENSADO');
  assert.equal(diag11.valorIcmsStEntrada ?? 0, 0);
  assert.equal(diag11.valorTotalDebito, 0);

  // Protocolo ICMS nº 111/2026 citado nas ferramentas SP -> PR em nov/2026
  const diag1 = res2026.itensDiagnostico['62431'];
  assert.match(diag1.fundamentacaoLegal || '', /111\/2026/);
  assert.equal(diag1.mvaAplicadaTipo, 'AJUSTADA');

  // CRT 1 (Simples Nacional): ZERO E111 (apenas DeSTDA / GR-PR)
  assert.equal(res2026.demonstrativoDifalPR.perfilContribuinte, 'simples_nacional');
  assert.ok(!res2026.demonstrativoDifalPR.prazoRecolhimento.codigosEfd.includes('E111'));
  assert.ok(
    res2026.demonstrativoDifalPR.prazoRecolhimento.codigosEfd.some((c) => /DeSTDA|GR-PR/i.test(c))
  );
  for (const ob of res2026.resumoDifalNota.obrigacoesAcessorias || []) {
    assert.ok(!/\bE111\b/i.test(ob), `Simples Nacional não pode citar E111: ${ob}`);
  }

  // Sessão Canônica CPC 16 + Relatório de Custos HTML -> CMV Líquido exato R$ 12.581,49 (11278.18 + 1303.31)
  const sessao = construirNotaFiscalAuditadaSessao({
    invoice: extracao,
    contextoEmpresa: {
      regime: 'simples',
      uf: 'PR',
      tipoEstabelecimento: 'comercio',
      inscritoEstadualPR: true,
    },
    destinacaoPadrao: 'comercializacao',
    incluirIbsCbsBcIcms: false,
    crtDestinatarioOverride: '1',
  });
  assert.equal(sessao.totaisCpc16.cmvLiquidoTotal, 12581.49);
  assert.equal(sessao.itens[2].tributacaoEstadual.cestDivergenteTabelaPr, true);
  assert.equal(sessao.itens[2].custoCpc16.tributosNaoRecuperaveis.icmsStEntradaArt11 ?? 0, 0);
  assert.equal(sessao.itens[10].custoCpc16.tributosNaoRecuperaveis.icmsStRetidoNfe, 134.92);
  assert.equal(sessao.itens[10].custoCpc16.tributosNaoRecuperaveis.icmsStEntradaArt11 ?? 0, 0);

  const relFallback = consolidarCustosEntradaCPC16(extracao.itens, {
    regime: 'simples',
    destinacao: 'comercializacao',
    ufOrigem: 'SP',
    ufDestino: 'PR',
  });
  const relCustos = converterSessaoAuditadaParaRelatorioCustos(sessao, relFallback);
  assert.equal(relCustos.custoTotalRealConsolidado, 12581.49);
  const htmlCustos = gerarRelatorioCustosDocumentoHtml(relCustos, 'detalhado');
  assert.match(htmlCustos, /12\.581,49/);
  assert.match(htmlCustos, /ICMS-ST Entrada \(Art\. 11\)|ST Ent\.:/);
});

test('NF-e Real 938571: Simulação 2027 (Consulta 48/2026 ativa -> 1315.64 + 1.18 = 1316.82) e Remetente SN CRT 1 (MVA Original -> 1067.64)', () => {
  const extracao2026 = montarExtracaoRealNfe938571();

  // 1) Simulação 2027 (incluirIbsCbsBcIcms: true):
  // Item #11 (62152) possui vIBS 0,29 + vCBS 2,57 = 2,86 sob Consulta SEFA/PR nº 48/2026,
  // gerando complemento quantitativo de 2,86 × 2,1112 × 19,5% = R$ 1,18 sobre o vICMSST = 134,92
  // retido na origem sem IBS/CBS na BC-ST.
  const resSim2027 = auditarDifalCompletoEntradaPR(extracao2026, {
    crtDestinatario: 1,
    inscritoEstadualPR: true,
    destinacaoPadrao: 'comercializacao',
    incluirIbsCbsBcIcms: true,
  });
  assert.equal(resSim2027.resumoDifalNota.totalIcmsStEntrada, 1315.64);
  assert.equal(resSim2027.resumoDifalNota.totalComplementoStEntrada, 1.18);
  assert.equal(resSim2027.resumoDifalNota.totalGeralRecolher, 1316.82);

  // 1b) NF-e emitida em 2027 com flag omitida -> padrão 2027+ (true)
  const extracao2027Default = montarExtracaoRealNfe938571({
    identificacao: { dataEmissao: '2027-02-10T10:00:00-03:00' },
  });
  const res2027Default = auditarDifalCompletoEntradaPR(extracao2027Default, {
    crtDestinatario: 1,
    inscritoEstadualPR: true,
    destinacaoPadrao: 'comercializacao',
  });
  assert.equal(res2027Default.demonstrativoDifalPR.parametrosAplicados.incluirIbsCbsBcIcms, true);
  assert.equal(res2027Default.resumoDifalNota.totalIcmsStEntrada, 1315.64);
  assert.equal(res2027Default.resumoDifalNota.totalComplementoStEntrada, 1.18);
  assert.equal(res2027Default.resumoDifalNota.totalGeralRecolher, 1316.82);

  // 2) Remetente Simples Nacional (crtEmitente = 1, sem Consulta 48/26) -> MVA Original -> 1067.64
  const extracaoRemSn = montarExtracaoRealNfe938571({
    emitente: { crt: '1' },
  });
  const resRemSn = auditarDifalCompletoEntradaPR(extracaoRemSn, {
    crtDestinatario: 1,
    inscritoEstadualPR: true,
    destinacaoPadrao: 'comercializacao',
    incluirIbsCbsBcIcms: false,
  });
  assert.equal(resRemSn.resumoDifalNota.totalIcmsStEntrada, 1067.64);
  assert.equal(resRemSn.resumoDifalNota.totalGeralRecolher, 1067.64);
  const item14RemSn = resRemSn.itensDiagnostico['60864'];
  assert.equal(item14RemSn.mvaAplicadaTipo, 'ORIGINAL');
});

test('POST /api/auditoria-relatorio (?format=html, txt, csv) com NF-e Real 938571: BC-ST, MVA, 1.303,31, memória passo a passo, segurança e ZERO E111', async () => {
  resetRateLimitStore();
  const extracao = montarExtracaoRealNfe938571();
  const resultado = auditarDifalCompletoEntradaPR(extracao, {
    crtDestinatario: 1,
    inscritoEstadualPR: true,
    destinacaoPadrao: 'comercializacao',
    incluirIbsCbsBcIcms: false,
  });

  const payload = montarPayloadRelatorioAuditoria({
    auditResult: {
      auditoria: {
        conformidadePct: 100,
        statusGeral: 'CONFORME',
        pendencias: [],
        alertas: [],
      },
      resumo: {},
    },
    extractedInvoice: extracao,
    regime: 'Simples Nacional',
    finalidade: 'Comercialização (Revenda)',
    apuracaoDifalNota: {
      resumoDifalNota: resultado.resumoDifalNota,
      itensDiagnostico: resultado.itensDiagnostico,
    },
    demonstrativoDifalPR: resultado.demonstrativoDifalPR,
    parametrosEntradaPr: {
      crtDestinatario: '1',
      perfilContribuinte: 'simples_nacional',
      destinacaoPredominante: 'comercializacao',
      inscritoCadIcmsPr: true,
      incluirIbsCbsBcIcms: false,
      aplicarDiferimentoParcialArt16: false,
    },
  });

  const resHtml = await POST(
    new Request('http://localhost/api/auditoria-relatorio?format=html', {
      method: 'POST',
      headers: { 'content-type': 'application/json', 'x-forwarded-for': '127.0.0.91' },
      body: JSON.stringify(payload),
    })
  );
  assert.equal(resHtml.status, 200);
  const html = await resHtml.text();
  assert.match(html, /ICMS-ST Entrada/);
  assert.match(html, /BC-ST/);
  assert.match(html, /MVA/);
  assert.match(html, /1\.303,31/);
  assert.match(html, /DeSTDA|GR-PR/);
  assert.ok(!/\bE111\b/i.test(html), 'Relatório HTML CRT 1 não pode conter E111');
  assert.match(html, /Memória de Cálculo|Base Operação ST/i);

  const resTxt = await POST(
    new Request('http://localhost/api/auditoria-relatorio?format=txt', {
      method: 'POST',
      headers: { 'content-type': 'application/json', 'x-forwarded-for': '127.0.0.92' },
      body: JSON.stringify(payload),
    })
  );
  assert.equal(resTxt.status, 200);
  const txt = await resTxt.text();
  assert.match(txt, /ICMS-ST Entrada.*1\.303,31/);
  assert.match(txt, /BC-ST/);
  assert.match(txt, /MVA/);
  assert.ok(!/\bE111\b/i.test(txt), 'Relatório TXT CRT 1 não pode conter E111');

  const resCsv = await POST(
    new Request('http://localhost/api/auditoria-relatorio?format=csv', {
      method: 'POST',
      headers: { 'content-type': 'application/json', 'x-forwarded-for': '127.0.0.93' },
      body: JSON.stringify(payload),
    })
  );
  assert.equal(resCsv.status, 200);
  const csvBytes = new Uint8Array(await resCsv.arrayBuffer());
  assert.equal(csvBytes[0], 0xef, 'CSV deve iniciar com BOM UTF-8 (0xEF)');
  assert.equal(csvBytes[1], 0xbb);
  assert.equal(csvBytes[2], 0xbf);
  const csv = Buffer.from(csvBytes).toString('utf8');
  assert.ok(csv.startsWith('\uFEFF'), 'CSV deve iniciar com UTF-8 BOM');
  assert.match(csv, /"BC-ST \(R\$\)"/);
  assert.match(csv, /"ICMS-ST Entrada \(R\$\)"/);
  assert.match(csv, /1303,31/);
});

test('JSDOM AuditoriaDifalResumoCard com NF-e Real 938571: Card 4 ICMS-ST Entrada, MVA/BC-ST, rodapé R$ 1.303,31, ZERO E111 e Drawer sem act()', async () => {
  const extracao = montarExtracaoRealNfe938571();
  const resultado = auditarDifalCompletoEntradaPR(extracao, {
    crtDestinatario: 1,
    inscritoEstadualPR: true,
    destinacaoPadrao: 'comercializacao',
    incluirIbsCbsBcIcms: false,
  });

  const dom = new JSDOM('<!doctype html><html><body><div id="difal-st-root"></div></body></html>', {
    url: 'http://localhost/',
  });
  const w = dom.window;
  const g = globalThis;
  const prevEnv = {
    window: g.window,
    document: g.document,
    navigator: g.navigator,
    consoleError: console.error,
    IS_REACT_ACT_ENVIRONMENT: g.IS_REACT_ACT_ENVIRONMENT,
  };
  const actWarnings = [];

  g.window = w;
  g.document = w.document;
  Object.defineProperty(g, 'navigator', { value: w.navigator, writable: true, configurable: true });
  for (const k of ['HTMLElement', 'HTMLButtonElement', 'Event', 'MouseEvent', 'Node', 'Text']) {
    if (w[k]) g[k] = w[k];
  }
  g.IS_REACT_ACT_ENVIRONMENT = true;
  console.error = (...args) => {
    const msg = args.map(String).join(' ');
    if (/\bact\(/i.test(msg) || /not wrapped in act/i.test(msg)) {
      actWarnings.push(msg);
    }
    prevEnv.consoleError(...args);
  };

  let root;
  try {
    const React = (await import('react')).default;
    const { act } = await import('react');
    const { createRoot } = await import('react-dom/client');
    const AuditoriaDifalResumoCard = (await import('../components/auditoria/AuditoriaDifalResumoCard.tsx')).default;

    const container = w.document.getElementById('difal-st-root');
    root = createRoot(container);

    function Harness() {
      const [expandido, setExpandido] = React.useState(true);
      const [selecionado, setSelecionado] = React.useState(null);
      return React.createElement(AuditoriaDifalResumoCard, {
        apuracaoDifalNota: {
          resumoDifalNota: resultado.resumoDifalNota,
          itensDiagnostico: resultado.itensDiagnostico,
        },
        demonstrativoDifalPR: resultado.demonstrativoDifalPR,
        expandirDemonstrativoDifal: expandido,
        setExpandirDemonstrativoDifal: setExpandido,
        notasDifalSessao: [],
        somatorioConsolidadoNotas: {
          qtdNotas: 1,
          totalBaseDifal: 0,
          totalDifalPrincipal: 0,
          totalAntecipacaoArt16: 0,
          totalIcmsStEntrada: 1303.31,
          totalFecop: 0,
          totalDifalGeral: 1303.31,
          qtdItensTributados: 10,
        },
        itemDifalSelecionado: selecionado,
        setItemDifalSelecionado: setSelecionado,
        onExportarRelatorio: () => {},
        pdfLoading: false,
      });
    }

    await act(async () => {
      root.render(React.createElement(Harness));
    });

    const cardSt = container.querySelector('[data-testid="card-icms-st-entrada-art11"]');
    const cardTotal = container.querySelector('[data-testid="card-total-debito-estadual"]');
    const rodapeSt = container.querySelector('[data-testid="rodape-icms-st-entrada"]');
    const rodapeTotal = container.querySelector('[data-testid="rodape-total-estadual"]');
    const tabela = container.querySelector('[data-testid="tabela-demonstrativo-difal-pr"]');

    assert.ok(cardSt && cardTotal && rodapeSt && rodapeTotal && tabela);
    assert.match(cardSt.textContent || '', /1\.303,31/);
    assert.match(cardTotal.textContent || '', /1\.303,31/);
    assert.match(rodapeSt.textContent || '', /1\.303,31/);
    assert.match(rodapeTotal.textContent || '', /1\.303,31/);
    assert.ok(!/\bE111\b/i.test(container.textContent || ''), 'CRT 1 não pode exibir E111');

    const botoesInspecionar = Array.from(tabela.querySelectorAll('button')).filter((b) =>
      /Inspecionar/i.test(b.textContent || '')
    );
    assert.equal(botoesInspecionar.length, 18);

    await act(async () => {
      botoesInspecionar[13].click(); // Item 14 (60864)
    });

    const textoDrawer = container.textContent || '';
    assert.match(textoDrawer, /BC-ST/i);
    assert.match(textoDrawer, /MVA Aplicada/i);
    assert.match(textoDrawer, /111\/2026/);
    assert.equal(actWarnings.length, 0, `Nao deve emitir avisos act(): ${actWarnings.join(' | ')}`);
  } finally {
    if (root) {
      const { act } = await import('react');
      await act(async () => {
        root.unmount();
      });
    }
    console.error = prevEnv.consoleError;
    g.window = prevEnv.window;
    g.document = prevEnv.document;
    Object.defineProperty(g, 'navigator', { value: prevEnv.navigator, writable: true, configurable: true });
    g.IS_REACT_ACT_ENVIRONMENT = prevEnv.IS_REACT_ACT_ENVIRONMENT;
    dom.window.close();
  }
});

// ════════════════════════════════════════════════════════════════════════════
// ETAPA V2: INTEGRIDADE CFOP / CEST / CST PIS-COFINS (SIMPLES NACIONAL)
// ════════════════════════════════════════════════════════════════════════════
test('V2: sanitizarCfopEntradaContraDevolucaoIndevida bloqueia 2201/2202/2411 em compra regular e preserva devolução real', () => {
  assert.equal(
    sanitizarCfopEntradaContraDevolucaoIndevida({
      cfopEntradaCandidato: '2201',
      cfopEmitente: '6101',
      destinacao: 'comercializacao',
      finNFe: '1',
    }),
    '2102'
  );
  assert.equal(
    sanitizarCfopEntradaContraDevolucaoIndevida({
      cfopEntradaCandidato: '2202',
      cfopEmitente: '6102',
      destinacao: 'comercializacao',
      finNFe: '1',
    }),
    '2102'
  );
  assert.equal(
    sanitizarCfopEntradaContraDevolucaoIndevida({
      cfopEntradaCandidato: '2411',
      cfopEmitente: '6403',
      destinacao: 'comercializacao',
      finNFe: '1',
    }),
    '2403'
  );
  // Devolução genuína é preservada
  assert.equal(
    sanitizarCfopEntradaContraDevolucaoIndevida({
      cfopEntradaCandidato: '2202',
      cfopEmitente: '6202',
      destinacao: 'comercializacao',
      finNFe: '4',
    }),
    '2202'
  );
  assert.equal(
    sanitizarCfopEntradaContraDevolucaoIndevida({
      cfopEntradaCandidato: '2411',
      cfopEmitente: '6411',
      destinacao: 'comercializacao',
      finNFe: '4',
    }),
    '2411'
  );
});

test('V2: auditarDifalCompletoEntradaPR mantém CFOP de origem e cfopEntrada válido (zero 2201/2202/2411)', () => {
  const res = auditarDifalCompletoEntradaPR(
    {
      identificacao: { numero: '938571', serie: '1', dataEmissao: '2026-11-15' },
      emitente: { uf: 'SP', nome: 'CORTAG INDUSTRIA', cnpj: '00808396000521', crt: 3 },
      destinatario: { uf: 'PR', nome: 'ALESSI MATERIAIS SN', cnpj: '80815574000157' },
      itens: [
        { index: 1, cProd: '62431', xProd: 'BROCA DE ACO RAPIDO 2,0 mm', ncm: '82075011', cest: '0801300', cfop: '6101', vProd: 100, tributos: { cstIcms: '00', pICMS: 12, vICMS: 12 } },
        { index: 11, cProd: '62152', xProd: 'SUPORTE DE POLIURETANO', ncm: '39269090', cest: '1002000', cfop: '6403', vProd: 100, tributos: { cstIcms: '10', pICMS: 12, vICMS: 12, vICMSST: 20 } },
      ],
    },
    { crtDestinatario: 1, inscritoEstadualPR: true, destinacaoPadrao: 'comercializacao' }
  );
  const itens = res.demonstrativoDifalPR.itens;
  assert.equal(itens.length, 2);
  assert.equal(itens[0].CFOP, '6101');
  assert.ok(['2102', '2403'].includes(itens[0].cfopEntrada));
  assert.equal(itens[1].CFOP, '6403');
  assert.equal(itens[1].cfopEntrada, '2403');
  for (const it of itens) {
    assert.ok(!['2201', '2202', '2411'].includes(it.cfopEntrada || ''), `CFOP de devolução indevido: ${it.cfopEntrada}`);
  }
});

test('V2: montarPayloadRelatorioAuditoria e /api/auditoria-relatorio saneiam CFOP, preservam CEST 1002000 e unificam CST 49 no SN', async () => {
  resetRateLimitStore();
  const extractedInvoice = {
    identificacao: { numero: '938571', serie: '1', dataEmissao: '2026-11-15' },
    emitente: { nome: 'CORTAG INDUSTRIA', cnpj: '00808396000521', uf: 'SP', crt: 3 },
    destinatario: { nome: 'ALESSI MATERIAIS SN', cnpj: '80815574000157', uf: 'PR' },
    itens: [
      { index: 1, cProd: '62431', xProd: 'BROCA DE ACO RAPIDO 2,0 mm', ncm: '82075011', cest: '0801300', cestDeclaradoXml: '0801300', cfop: '6101', vProd: 100, tributos: { cstIcms: '00', pICMS: 12, vICMS: 12, cstPis: '01' } },
      { index: 11, cProd: '62152', xProd: 'SUPORTE DE POLIURETANO', ncm: '39269090', cest: '1002000', cestDeclaradoXml: '1002000', cfop: '6403', vProd: 100, tributos: { cstIcms: '10', pICMS: 12, vICMS: 12, vICMSST: 20, cstPis: '01' } },
    ],
  };

  // Simula resultado IA contaminado (sem CEST, com CFOP devolução 2202/2411 e CST PIS 01/50)
  const auditResultContaminado = {
    statusGlobal: 'Regular',
    motor: 'Ollama Local',
    regime: 'Simples Nacional',
    finalidade: 'comercializacao',
    itens: [
      { index: 1, cProd: '62431', xProd: 'BROCA DE ACO RAPIDO 2,0 mm', ncm: '82075011', cfopEntrada: '2201', cstIcmsEntrada: '00', cstPisCofinsEntrada: '01' },
      { index: 11, cProd: '62152', xProd: 'SUPORTE DE POLIURETANO', ncm: '39269090', cfopEntrada: '2411', cstIcmsEntrada: '60', cstPisCofinsEntrada: '50' },
    ],
  };

  for (const format of ['html', 'txt']) {
    const payload = montarPayloadRelatorioAuditoria({
      auditResult: auditResultContaminado,
      resultadoOrquestracao: null,
      extractedInvoice,
      notaAuditadaSessao: null,
      apuracaoDifalNota: null,
      demonstrativoDifalPR: null,
      parametrosEntradaPr: { crtDestinatario: 1, perfilContribuinte: 'simples_nacional' },
      destinacaoPorItem: {},
      destinacaoPadrao: 'comercializacao',
      regime: 'Simples Nacional',
      finalidade: 'comercializacao',
      datasetSaneamento: null,
      format,
    });
    assert.ok(payload);
    assert.equal(payload.itens[1].cest, '1002000');
    assert.equal(payload.itens[0].cfopEntrada, '2102');
    assert.equal(payload.itens[1].cfopEntrada, '2403');
    assert.equal(payload.itens[0].cstPisCofinsEntrada, '49');
    assert.equal(payload.itens[1].cstPisCofinsEntrada, '49');

    const req = new Request('http://localhost/api/auditoria-relatorio', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload),
    });
    const resp = await POST(req);
    assert.equal(resp.status, 200);
    const body = await resp.text();
    assert.ok(body.includes('1002000'), `Formato ${format} deve exibir CEST 1002000`);
    assert.ok(!body.includes('CEST: N/A'), `Formato ${format} não deve exibir CEST: N/A para itens com <CEST> no XML`);
    assert.ok(!/\b(?:2201|2202|2411)\b/.test(body), `Formato ${format} não deve conter CFOP de devolução em compra regular`);
    assert.ok(body.includes('49'), `Formato ${format} deve exibir CST PIS/COFINS 49 para SN`);
  }

  // Valida que adaptAuditResultForERP também saneia campos aninhados e respeita identificacao.finNFe = 4
  const { adaptAuditResultForERP } = await import('../components/AuditoriaEntrada.tsx');
  const adapted = adaptAuditResultForERP(
    {
      statusGlobal: 'Regular',
      itens: [
        {
          index: 1,
          cProd: '62431',
          xProd: 'BROCA DE ACO RAPIDO 2,0 mm',
          ncm: { declarado: '82075011', auditado: '82075011' },
          cfop: { saidaFornecedor: '6101', entradaSugerido: '2201' },
          pisCofins: { cstPisCofinsEntradaSugerido: '70', permiteCredito: true },
        },
      ],
    },
    { ...extractedInvoice, identificacao: { ...extractedInvoice.identificacao, finNFe: '1' } },
    'ollama',
    'Simples Nacional',
    'comercializacao'
  );
  assert.equal(adapted.itens[0].cfopEntrada, '2102');
  assert.equal(adapted.itens[0].cfop.entradaSugerido, '2102');
  assert.equal(adapted.itens[0].cstPisCofinsEntrada, '49');
  assert.equal(adapted.itens[0].pisCofins.cstPisCofinsEntradaSugerido, '49');
  assert.equal(adapted.itens[0].pisCofins.permiteCredito, false);
  assert.equal(adapted.itens[0].cest, '0801300');

  // CRT 1 via parametrosEntradaPr mesmo sem string "Simples" no regime + CST 70 deve virar 49
  const reqCrt = new Request('http://localhost/api/auditoria-relatorio', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      format: 'txt',
      parametrosEntradaPr: { crtDestinatario: 1 },
      identificacao: { finNFe: '1' },
      itens: [
        {
          cProd: '62431',
          xProd: 'BROCA',
          ncm: '82075011',
          cestDeclaradoXml: '0801300',
          cfopEntrada: '2202',
          cstPisCofinsEntrada: '70',
        },
      ],
    }),
  });
  const respCrt = await POST(reqCrt);
  assert.equal(respCrt.status, 200);
  const txtCrt = await respCrt.text();
  assert.ok(!txtCrt.includes('2202'), 'CRT 1 em compra regular não deve exibir CFOP 2202');
  assert.ok(txtCrt.includes('CST 49'), 'CRT 1 sem regime explícito deve unificar CST 49 (mesmo vindo 70)');
  assert.ok(txtCrt.includes('0801300'), 'cestDeclaradoXml deve preencher CEST ausente');
});
