import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import {
  avaliarDesconformidadeDePara,
  calcularResumoKpisDePara,
  gerarPlaybookConformidade,
} from '../lib/fiscal/de-para/index.ts';

test('E1-1 Severidade BLOQUEANTE cobre NCM inválido, entrada divergente, ST excluída PR, Rejeição 928, origem importada != 4%, CST/regime e CFOP/UF', () => {
  // 1) NCM inválido + entrada divergente (preservando ncmEscrituradoEntrada imutável)
  const resInvalido = avaliarDesconformidadeDePara({
    trilha: 'ENTRADA_XML',
    codigoProduto: 'ENT-001',
    descricaoProduto: 'Notebook Dell Latitude',
    ncmAtual: '00000000',
    ncmEscrituradoEntrada: '39269090',
    ncmRecomendado: '84713012',
    ncmValidoSiscomex: false,
    regimeTributario: 'real',
    ufOrigem: 'SP',
    ufDestino: 'PR',
    dataFatoGerador: '2026-06-01',
    cfopAtual: '2102',
    cstOuCsosnAtual: '00',
    cClassTrib: '000001',
  });
  assert.equal(resInvalido.severidade, 'BLOQUEANTE');
  assert.equal(resInvalido.ncmEscrituradoEntrada, '39269090', 'ncmEscrituradoEntrada deve permanecer imutável');
  assert.ok(resInvalido.ocorrencias.some((o) => o.codigo === 'NCM_INVALIDO_SISCOMEX' && o.severidade === 'BLOQUEANTE'));
  assert.ok(resInvalido.ocorrencias.some((o) => o.codigo === 'NCM_ENTRADA_DIVERGENTE_NATUREZA' && o.severidade === 'BLOQUEANTE'));

  // 2) ST aplicada a NCM excluído no PR (8471.30.12 - Decreto 12.828/2026) + Rejeição 928 (cBenef em CST 10)
  const resStExcluida = avaliarDesconformidadeDePara({
    trilha: 'SAIDA_ERP',
    codigoProduto: 'NB-01',
    descricaoProduto: 'Notebook portátil 14 polegadas',
    ncmAtual: '84713012',
    ncmRecomendado: '84713012',
    ncmValidoSiscomex: true,
    confiancaNcmPct: 95,
    regimeTributario: 'presumido',
    ufOrigem: 'PR',
    ufDestino: 'PR',
    dataFatoGerador: '2026-06-01',
    cfopAtual: '5405',
    cstOuCsosnAtual: '10',
    cBenefAtual: 'PR820001',
    stAplicada: true,
    mvaAplicadaPct: 40,
    cClassTrib: '000001',
  });
  assert.equal(resStExcluida.severidade, 'BLOQUEANTE');
  assert.ok(resStExcluida.ocorrencias.some((o) => o.codigo === 'ST_APLICADA_NCM_EXCLUIDO_PR'));
  assert.ok(resStExcluida.ocorrencias.some((o) => o.codigo === 'CONFLITO_CBENEF_REJEICAO_928'));

  // 3) Origem importada (1/2/3/8) em interestadual com alíquota 12% (!= 4%), incompatibilidade CST/CSOSN e CFOP/UF
  const resImportado = avaliarDesconformidadeDePara({
    trilha: 'SAIDA_ERP',
    codigoProduto: 'IMP-01',
    descricaoProduto: 'Refrigerante importado lata 350ml',
    ncmAtual: '22021000',
    ncmValidoSiscomex: true,
    confiancaNcmPct: 95,
    regimeTributario: 'simples',
    ufOrigem: 'PR',
    ufDestino: 'SC',
    dataFatoGerador: '2026-06-01',
    origemMercadoria: '1',
    aliqIcmsAplicadaPct: 12,
    cfopAtual: '5102', // Interna indevida em operação PR -> SC
    cstOuCsosnAtual: '00', // CST de regime normal em Simples Nacional
    cClassTrib: '000001',
  });
  assert.equal(resImportado.severidade, 'BLOQUEANTE');
  assert.ok(resImportado.ocorrencias.some((o) => o.codigo === 'ORIGEM_IMPORTADA_ALIQ_DIFERENTE_4'));
  assert.ok(resImportado.ocorrencias.some((o) => o.codigo === 'INCOMPATIBILIDADE_CST_CSOSN_REGIME'));
  assert.ok(resImportado.ocorrencias.some((o) => o.codigo === 'INCOMPATIBILIDADE_CFOP_OPERACAO_UF'));
});

test('E1-2 Severidade ALERTA cobre baixa aderência NCM <= 85%, cesta básica, partes/peças faixa 12% e IBS/CBS pendente preservando DEP-6', () => {
  // 1) Aderência semântica <= 85% + IBS/CBS pendente (DEP-6: cClassTrib vazio, nunca '000001')
  const resAlerta = avaliarDesconformidadeDePara({
    trilha: 'LOTE_CADASTRO',
    codigoProduto: 'LOT-01',
    descricaoProduto: 'Perfume importado frasco',
    ncmAtual: '33030010', // Coberto em mva-st-pr.json -> sem PENDENCIA_COBERTURA
    ncmValidoSiscomex: true,
    confiancaNcmPct: 78,
    regimeTributario: 'presumido',
    ufOrigem: 'PR',
    ufDestino: 'PR',
    dataFatoGerador: '2026-06-01',
    cfopAtual: '5405',
    cstOuCsosnAtual: '60',
    cestAtual: '2000700',
    cClassTrib: '',
    enquadramentoIbsCbsPendente: true,
  });
  assert.equal(resAlerta.severidade, 'ALERTA');
  assert.equal(resAlerta.aliquotasVigentes.reformaTributaria.cClassTrib, '', 'DEP-6: não pode atribuir 000001 quando pendente');
  assert.equal(resAlerta.aliquotasVigentes.reformaTributaria.enquadramentoPendente, true);
  assert.ok(resAlerta.ocorrencias.some((o) => o.codigo === 'ADERENCIA_SEMANTICA_NCM_BAIXA'));
  assert.ok(resAlerta.ocorrencias.some((o) => o.codigo === 'ENQUADRAMENTO_IBS_CBS_PENDENTE'));

  // 2) Cesta básica a confirmar (1905.90) + Restrição partes/peças em faixa 12% (8432.90)
  const resPao = avaliarDesconformidadeDePara({
    trilha: 'SAIDA_ERP',
    codigoProduto: 'PAN-01',
    descricaoProduto: 'Pão francês congelado',
    ncmAtual: '19059090',
    ncmValidoSiscomex: true,
    confiancaNcmPct: 92,
    regimeTributario: 'presumido',
    ufOrigem: 'PR',
    ufDestino: 'PR',
    cfopAtual: '5102',
    cstOuCsosnAtual: '00',
    cClassTrib: '200003',
  });
  assert.ok(resPao.ocorrencias.some((o) => o.codigo === 'CONFIRMACAO_CESTA_BASICA_PR' && o.severidade === 'ALERTA'));

  const resParte = avaliarDesconformidadeDePara({
    trilha: 'SAIDA_ERP',
    codigoProduto: 'PEC-12',
    descricaoProduto: 'Peça de reposição para colheitadeira agrícola',
    ncmAtual: '84339090',
    ncmValidoSiscomex: true,
    confiancaNcmPct: 92,
    ehParteOuPeca: true,
    regimeTributario: 'presumido',
    ufOrigem: 'PR',
    ufDestino: 'PR',
    cfopAtual: '5102',
    cstOuCsosnAtual: '00',
    cClassTrib: '200038',
    requerConferenciaAnexoIX: true,
  });
  assert.ok(resParte.ocorrencias.some((o) => o.codigo === 'RESTRICAO_PARTES_PECAS_FAIXA_12' && o.severidade === 'ALERTA'));
  assert.ok(resParte.ocorrencias.some((o) => o.codigo === 'ENQUADRAMENTO_IBS_CBS_PENDENTE' && o.severidade === 'ALERTA'));
});

test('E1-3 PENDENCIA_COBERTURA impede falso CONFORME quando NCM não consta nas tabelas parciais do PR', () => {
  // 61091000 não está listado em rules/mva-st-pr.json nem nas exclusões/monofásicos -> não pode dar CONFORME falso
  const resParcial = avaliarDesconformidadeDePara({
    trilha: 'SAIDA_ERP',
    codigoProduto: 'CAM-01',
    descricaoProduto: 'Camiseta malha algodão',
    ncmAtual: '61091000',
    ncmValidoSiscomex: true,
    confiancaNcmPct: 96,
    regimeTributario: 'presumido',
    ufOrigem: 'PR',
    ufDestino: 'PR',
    dataFatoGerador: '2026-06-01',
    cfopAtual: '5102',
    cstOuCsosnAtual: '00',
    cClassTrib: '000001',
    cstIbsCbs: '000',
    enquadramentoIbsCbsPendente: false,
  });
  assert.equal(resParcial.coberturaTabelasPr.mvaStCoberto, false);
  assert.equal(resParcial.severidade, 'PENDENCIA_COBERTURA');
  assert.ok(resParcial.ocorrencias.some((o) => o.codigo === 'COBERTURA_PARCIAL_TABELAS_PR'));
});

test('E1-4 CONFORME quando coberto sem bloqueantes/alertas e separa ICMS base PR + FECOP + Consulta SEFA/PR 48/2026', () => {
  const resConforme = avaliarDesconformidadeDePara({
    trilha: 'SAIDA_ERP',
    codigoProduto: 'CERV-01',
    descricaoProduto: 'Cerveja pilsen lata 350ml',
    ncmAtual: '22030000', // Coberto em mva-st-pr.json e fecóp validado em icms-pr-matriz.json
    ncmValidoSiscomex: true,
    confiancaNcmPct: 96,
    regimeTributario: 'presumido',
    ufOrigem: 'PR',
    ufDestino: 'PR',
    dataFatoGerador: '2026-06-01',
    anoCalendario: 2026,
    cfopAtual: '5405',
    cstOuCsosnAtual: '60',
    cestAtual: '0302100',
    cClassTrib: '000001',
    cstIbsCbs: '000',
    enquadramentoIbsCbsPendente: false,
  });

  assert.equal(resConforme.severidade, 'CONFORME');
  assert.equal(resConforme.coberturaTabelasPr.mvaStCoberto, true);
  assert.equal(resConforme.coberturaTabelasPr.cbenefCoberto, true);
  assert.equal(resConforme.aliquotasVigentes.icmsInternoBasePrPct, 27);
  assert.equal(resConforme.aliquotasVigentes.fecopPct, 2);
  assert.equal(resConforme.aliquotasVigentes.icmsTotalPrPct, 29);
  assert.equal(resConforme.aliquotasVigentes.marcacaoFecopErp, '##FECOP2.00##');
  assert.equal(resConforme.aliquotasVigentes.consultaSefaPr48_2026Aplicavel, false);
  assert.ok(resConforme.aliquotasVigentes.observacaoConsultaSefaPr48_2026?.includes('Consulta SEFA/PR nº 48/2026'));

  const resumo = calcularResumoKpisDePara([
    { severidade: 'BLOQUEANTE', ocorrencias: [{ codigo: 'A' }, { codigo: 'B' }] },
    { severidade: 'ALERTA', ocorrencias: [{ codigo: 'C' }] },
    { severidade: 'PENDENCIA_COBERTURA', ocorrencias: [{ codigo: 'D' }] },
    { severidade: 'CONFORME', ocorrencias: [] },
  ]);
  assert.deepEqual(resumo, {
    totalItens: 4,
    bloqueantes: 1,
    alertas: 1,
    pendenciasCobertura: 1,
    conformes: 1,
    totalOcorrencias: 4,
  });
});

test('E1-5 Playbooks diferenciam ENTRADA_XML (Art. 299, Art. 79-C, EFD PR*) de SAIDA_ERP / LOTE_CADASTRO (FECOP e ERP)', () => {
  // Entrada XML com NCM divergente, ST excluída e operação interestadual (DIFAL)
  const evalEntrada = avaliarDesconformidadeDePara({
    trilha: 'ENTRADA_XML',
    codigoProduto: 'ENT-99',
    descricaoProduto: 'Notebook corporativo',
    ncmAtual: '39269090',
    ncmEscrituradoEntrada: '39269090',
    ncmRecomendado: '84713012',
    ncmValidoSiscomex: true,
    confiancaNcmPct: 92,
    regimeTributario: 'real',
    ufOrigem: 'SP',
    ufDestino: 'PR',
    dataFatoGerador: '2026-06-01',
    cfopAtual: '2556', // Uso/consumo -> DIFAL aplicável
    cstOuCsosnAtual: '60',
    stAplicada: true,
    cClassTrib: '000001',
  });

  const pbEntrada = gerarPlaybookConformidade({
    trilha: 'ENTRADA_XML',
    ncmEscrituradoEntrada: evalEntrada.ncmEscrituradoEntrada,
    ncmAtual: '39269090',
    ncmRecomendado: '84713012',
    ocorrencias: evalEntrada.ocorrencias,
    aliquotasVigentes: evalEntrada.aliquotasVigentes,
    camposComparativos: evalEntrada.camposComparativos,
    operacaoInterestadual: true,
  });

  const textoEntrada = pbEntrada.map((p) => `${p.acao} ${p.observacao || ''}`).join('\n');
  const codigosEfd = pbEntrada.map((p) => p.codigoAjusteEfd).filter(Boolean);
  assert.ok(textoEntrada.includes('39269090') && /imutável|intacto/i.test(textoEntrada));
  assert.ok(/Art\. 299 RICMS\/PR|Art\. 299/i.test(textoEntrada) && /CC-e/i.test(textoEntrada));
  assert.ok(/Art\. 79-C/i.test(textoEntrada));
  assert.ok(/devolução|nota complementar|recusa/i.test(textoEntrada));
  assert.ok(codigosEfd.includes('PR020216'));
  assert.ok(codigosEfd.includes('PR000092'));
  assert.ok(codigosEfd.includes('PR020021'));
  assert.ok(codigosEfd.includes('PR020170'));
  assert.ok(/futuras saídas/i.test(textoEntrada));

  // Saída ERP com FECOP e ajuste cadastral
  const evalSaida = avaliarDesconformidadeDePara({
    trilha: 'SAIDA_ERP',
    codigoProduto: 'COS-01',
    descricaoProduto: 'Perfume importado',
    ncmAtual: '33030010',
    ncmValidoSiscomex: true,
    confiancaNcmPct: 95,
    regimeTributario: 'presumido',
    ufOrigem: 'PR',
    ufDestino: 'PR',
    dataFatoGerador: '2026-06-01',
    cfopAtual: '5405',
    cstOuCsosnAtual: '10',
    cBenefAtual: 'PR820001',
    cClassTrib: '',
    enquadramentoIbsCbsPendente: true,
  });
  const pbSaida = gerarPlaybookConformidade({
    trilha: 'SAIDA_ERP',
    ncmAtual: '33030010',
    ncmRecomendado: '33030010',
    ocorrencias: evalSaida.ocorrencias,
    aliquotasVigentes: evalSaida.aliquotasVigentes,
    camposComparativos: evalSaida.camposComparativos,
    operacaoInterestadual: false,
  });
  const textoSaida = pbSaida.map((p) => `${p.acao} ${p.observacao || ''}`).join('\n');
  assert.ok(textoSaida.includes('##FECOP2.00##'), 'Deve incluir marcação ##FECOP2.00## no ERP');
  assert.ok(/cClassTrib|IBS\/CBS/i.test(textoSaida));
  assert.ok(!/PR020216|Art\. 299/.test(textoSaida), 'Trilha SAIDA_ERP não deve misturar orientações exclusivas de XML de entrada');
});

test('E1-6 Isomorfismo estrito e respeito à fronteira DEP-1', async () => {
  const arquivos = [
    'lib/types/de-para-fiscal.ts',
    'lib/fiscal/de-para/regras-desconformidade.ts',
    'lib/fiscal/de-para/playbooks-conformidade.ts',
    'lib/fiscal/de-para/index.ts',
  ];
  for (const arq of arquivos) {
    const src = await fs.readFile(arq, 'utf8');
    assert.ok(!/from\s+['"]node:/.test(src), `${arq} não pode importar módulos node:*`);
    assert.ok(!/from\s+['"](?:@\/)?(?:components|app)\//.test(src), `${arq} viola DEP-1 importando UI/rotas`);
  }
});
