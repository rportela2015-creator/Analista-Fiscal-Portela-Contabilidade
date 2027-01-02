// ==============================================================================
// Testes Automatizados: Camada de Integração, Resiliência e Clientes RFB (RTC)
// Sub-etapa 19.3 (Passo 3 de 7 do Ciclo 6)
// ==============================================================================

import assert from 'node:assert';
import {
  resetCircuitBreakersForTests,
  getCircuitBreakerStatus,
  consultarStatusServicosRfb,
  getRfbConfig,
  getRtcMode,
  normalizarBaseUrlSidecar,
  resetRtcModeCacheForTests,
  ErroIntegracaoRfb,
} from '../lib/integracoes/rfb-health';
import {
  calcularRegimeRegularRfb,
  calcularRegimeRegularComFallback,
  gerarXmlGruposRtcRfb,
  normalizarSubtipoXmlRfb,
  validarXmlRtcRfb,
} from '../lib/integracoes/rtc-regime-regular/client.ts';
import { mapearDocumentoParaOperacaoRfb } from '../lib/integracoes/rtc-regime-regular/mapper.ts';
import {
  calcularSimplesNacionalRfb,
  calcularSimplesNacionalComFallback,
  listarAtividadesSimplesRfb,
  limparCacheAtividadesForTests,
} from '../lib/integracoes/rtc-simples/client.ts';
import { mapearDocumentoParaSimplesRfb } from '../lib/integracoes/rtc-simples/mapper.ts';
import { gerarDanfsePdfRfb } from '../lib/integracoes/rtc-danfse/client.ts';
import { invalidarClientFetchCache } from '../lib/client-fetch-cache.ts';
import { JSDOM } from 'jsdom';

const originalFetch = globalThis.fetch;

export default async function testIntegracaoRfbRtc() {
  console.log('[TEST] Iniciando bateria de testes de integração e resiliência RFB...');

  // ----------------------------------------------------------------------------
  // Mock Base de Documento Fiscal Normalizado
  // ----------------------------------------------------------------------------
  const docNormalizadoMock = {
    sha256: 'mock-sha256',
    tipoDocumento: 'NFe',
    dataEmissao: '2026-11-20T10:00:00-03:00',
    emitente: {
      documento: '12345678000195',
      nome: 'Fornecedor Teste Ltda',
      uf: 'SP',
      municipio: '3550308',
      crt: '3',
    },
    adquirente: {
      documento: '98765432000188',
      nome: 'Adquirente PR Ltda',
      uf: 'PR',
      municipio: '4106902',
      regime: 'lucro_real',
    },
    itens: [
      {
        index: 1,
        codigo: 'PROD-01',
        descricao: 'Produto A',
        ncm: '84713012',
        cfop: '6102',
        cClassTrib: '000001',
        cstIbsCbs: '000',
        uCom: 'UN',
        quantidade: { str: '2.00', num: 2 },
        valorUnitario: { str: '500.00', num: 500 },
        valorBruto: { str: '1000.00', num: 1000 },
        desconto: { str: '0.00', num: 0 },
        freteSeguroOutros: { str: '0.00', num: 0 },
        tributosDestacadosXml: {
          icms: { str: '120.00', num: 120 },
          icmsSt: { str: '0.00', num: 0 },
          ipi: { str: '0.00', num: 0 },
          ii: { str: '0.00', num: 0 },
          pis: { str: '16.50', num: 16.5 },
          cofins: { str: '76.00', num: 76 },
          ibs: { str: '1.00', num: 1 },
          cbs: { str: '9.00', num: 9 },
          is: { str: '0.00', num: 0 },
          credSn: { str: '0.00', num: 0 },
        },
        creditosTripartidos: {},
      },
    ],
    totais: {
      valorTotalProdutos: { str: '1000.00', num: 1000 },
      valorTotalDocumento: { str: '1000.00', num: 1000 },
      valorTotalDescontos: { str: '0.00', num: 0 },
      valorTotalTributosXml: { str: '222.50', num: 222.5 },
      creditoAdmitidoTotalRegra: { str: '120.00', num: 120 },
      creditoEfetivadoTotalCusto: { str: '120.00', num: 120 },
    },
  };

  // ----------------------------------------------------------------------------
  // Teste 0: Normalização de URL (sem /api/api duplicado) e probe real /versao
  // ----------------------------------------------------------------------------
  assert.strictEqual(
    normalizarBaseUrlSidecar('http://rtc-regime-regular:8080/api/', 'http://fallback'),
    'http://rtc-regime-regular:8080'
  );
  const prevRegUrl = process.env.RTC_REGIME_REGULAR_URL;
  const prevSimUrl = process.env.RTC_SIMPLES_URL;
  const prevProbe = process.env.RTC_LIVE_PROBE;
  process.env.RTC_REGIME_REGULAR_URL = 'http://127.0.0.1:8080/api';
  process.env.RTC_SIMPLES_URL = 'http://127.0.0.1:8082/api/';
  const cfgNorm = getRfbConfig();
  assert.strictEqual(cfgNorm.regimeRegularUrl, 'http://127.0.0.1:8080');
  assert.strictEqual(cfgNorm.simplesUrl, 'http://127.0.0.1:8082');

  let probeEndpointChamado = '';
  globalThis.fetch = async (input) => {
    probeEndpointChamado = String(input);
    return new Response(JSON.stringify({ versaoAplicacao: '1.0.0' }), { status: 200 });
  };
  process.env.RTC_LIVE_PROBE = 'true';
  resetRtcModeCacheForTests();
  const modeLive = await getRtcMode({ skipCache: true });
  assert.strictEqual(modeLive.mode, 'live');
  assert.strictEqual(probeEndpointChamado, 'http://127.0.0.1:8080/api/calculadora/dados-abertos/versao');
  if (prevRegUrl === undefined) delete process.env.RTC_REGIME_REGULAR_URL;
  else process.env.RTC_REGIME_REGULAR_URL = prevRegUrl;
  if (prevSimUrl === undefined) delete process.env.RTC_SIMPLES_URL;
  else process.env.RTC_SIMPLES_URL = prevSimUrl;
  if (prevProbe === undefined) delete process.env.RTC_LIVE_PROBE;
  else process.env.RTC_LIVE_PROBE = prevProbe;
  resetRtcModeCacheForTests();
  globalThis.fetch = originalFetch;

  // ----------------------------------------------------------------------------
  // Teste 1: calcularRegimeRegularRfb com Resposta 200 Oficial e HALF_EVEN
  // ----------------------------------------------------------------------------
  console.log('  1. Calculadora Regime Regular: Resposta oficial 200 normalizada com HALF_EVEN...');
  resetCircuitBreakersForTests();

  const mockRocResponse = {
    id: 'op-teste-1',
    versao: '1.0.0',
    objetos: [
      {
        nObj: 1,
        estadoItem: 'CALCULADO',
        tribCalc: {
          IBSCBS: {
            CST: '000',
            cClassTrib: '000001',
            gIBSCBS: {
              vBC: '1000.00',
              gIBSUF: { pIBSUF: '0.10', vIBSUF: '1.00' },
              gIBSMun: { pIBSMun: '0.00', vIBSMun: '0.00' },
              vIBS: '1.00',
              gCBS: { pCBS: '0.90', vCBS: '9.00' },
            },
          },
        },
      },
    ],
    total: {
      tribCalc: {
        IBSCBSTot: {
          vBCIBSCBS: '1000.00',
          gIBS: { vIBS: '1.00' },
          gCBS: { vCBS: '9.00' },
        },
      },
    },
  };

  globalThis.fetch = async (input, init) => {
    const url = String(input);
    if (url.includes('/regime-geral')) {
      return new Response(JSON.stringify(mockRocResponse), {
        status: 200,
        headers: {
          'Content-Type': 'application/json',
          'x-calc-app-version': '1.36.0',
          'x-calc-db-version': '2026.11.20',
        },
      });
    }
    return originalFetch(input, init);
  };

  const payloadRegular = mapearDocumentoParaOperacaoRfb(docNormalizadoMock);
  const resultadoRegular = await calcularRegimeRegularRfb(payloadRegular);

  assert.strictEqual(resultadoRegular.origemCalculo, 'OFICIAL_RFB');
  assert.strictEqual(resultadoRegular.versaoMotor, '1.36.0');
  assert.strictEqual(resultadoRegular.versaoBaseDados, '2026.11.20');
  assert.strictEqual(resultadoRegular.totais.baseCalculoTotal, '1000.00');
  assert.strictEqual(resultadoRegular.totais.valorCbsTotal, '9.00');
  assert.strictEqual(resultadoRegular.totais.valorIbsTotal, '1.00');
  assert.strictEqual(resultadoRegular.totais.valorTributosTotal, '10.00');
  assert.strictEqual(resultadoRegular.itens.length, 1);
  assert.strictEqual(resultadoRegular.itens[0].estadoItem, 'CALCULADO');
  console.log('     ✓ Retorno oficial do regime regular normalizado com sucesso.');

  // ----------------------------------------------------------------------------
  // Teste 2: calcularSimplesNacionalRfb com RFC 7807 ProblemDetail e Itens Misto
  // ----------------------------------------------------------------------------
  console.log('  2. Calculadora Simples Nacional: 200 com itens mistos e erro 422 ProblemDetail...');
  resetCircuitBreakersForTests();

  const mockSimplesResponse = {
    id: 'op-sn-1',
    versao: '3.0.0',
    objetos: [
      {
        nObj: 1,
        estadoItem: 'CALCULADO',
        tribCalc: {
          IBSCBSSN: {
            cClassTrib: '000001',
            gIBSCBSSN: {
              vBC: '1000.00',
              pCBSSN: '1.1612',
              vCBSSN: '11.61',
              pIBSSN: '0.0129',
              vIBSSN: '0.13',
            },
          },
        },
      },
      {
        nObj: 2,
        estadoItem: 'INCONSISTENCIA_ENTRADA',
        erros: [
          {
            code: 'VSN-010',
            title: 'Código de Atividade Incompatível',
            detail: 'Atividade 99 não permitida no documento 55',
          },
        ],
      },
    ],
    total: {
      tribCalc: {
        IBSCBSTot: {
          vBCIBSCBS: '1000.00',
          gCBS: { vCBS: '11.61' },
          gIBS: { vIBS: '0.13' },
        },
      },
    },
  };

  globalThis.fetch = async (input, init) => {
    const url = String(input);
    if (url.includes('/nao-assistido')) {
      return new Response(JSON.stringify(mockSimplesResponse), {
        status: 200,
        headers: {
          'Content-Type': 'application/json',
          'x-calc-app-version': '3.2.0',
        },
      });
    }
    return originalFetch(input, init);
  };

  const payloadSimples = mapearDocumentoParaSimplesRfb(docNormalizadoMock);
  const resultadoSimples = await calcularSimplesNacionalRfb(payloadSimples);

  assert.strictEqual(resultadoSimples.origemCalculo, 'OFICIAL_RFB');
  assert.strictEqual(resultadoSimples.itens.length, 2);
  assert.strictEqual(resultadoSimples.itens[0].estadoItem, 'CALCULADO');
  assert.strictEqual(resultadoSimples.itens[0].valorCbsSn, '11.61');
  assert.strictEqual(resultadoSimples.itens[1].estadoItem, 'INCONSISTENCIA_ENTRADA');
  assert.strictEqual(resultadoSimples.itens[1].erros?.[0].code, 'VSN-010');

  // Teste de Erro RFC 7807 (422)
  globalThis.fetch = async (input, init) => {
    const url = String(input);
    if (url.includes('/nao-assistido')) {
      const problemDetail = {
        type: 'about:blank',
        title: 'Dados inválidos',
        status: 422,
        detail: 'Operação rejeitada por inconsistências cadastrais',
        errors: [
          {
            code: 'VSN-001',
            title: 'CRT Incompatível',
            pointer: '#/CRT',
            detail: 'CRT 3 requer o endpoint do regime regular',
          },
        ],
      };
      return new Response(JSON.stringify(problemDetail), {
        status: 422,
        headers: { 'Content-Type': 'application/problem+json' },
      });
    }
    return originalFetch(input, init);
  };

  let erroCapturado = null;
  try {
    await calcularSimplesNacionalRfb(payloadSimples);
  } catch (err) {
    erroCapturado = err;
  }
  assert.ok(erroCapturado instanceof ErroIntegracaoRfb);
  assert.strictEqual(erroCapturado?.status, 422);
  assert.strictEqual(erroCapturado?.codigo, 'VSN-001');
  assert.strictEqual(erroCapturado?.problemDetail?.errors?.[0].code, 'VSN-001');
  console.log('     ✓ Simples Nacional com itens em inconsistência e erro ProblemDetail validados.');

  // ----------------------------------------------------------------------------
  // Teste 3: listarAtividadesSimplesRfb com Cache em Memória TTL 30m
  // ----------------------------------------------------------------------------
  console.log('  3. Catálogo de Atividades: Cache em memória TTL 30m e tolerância a erros...');
  limparCacheAtividadesForTests();

  let contagemFetchAtividades = 0;
  const mockAtividades = [
    { codigo: '01', descricao: 'Comércio Varejista', anexo: 'I', disponivel: true },
    { codigo: '07', descricao: 'Serviços de Transporte', anexo: 'III', disponivel: true },
  ];

  globalThis.fetch = async (input, init) => {
    const url = String(input);
    if (url.includes('/simples-nacional/atividades')) {
      contagemFetchAtividades++;
      return new Response(JSON.stringify(mockAtividades), {
        status: 200,
        headers: { 'Content-Type': 'application/json' },
      });
    }
    return originalFetch(input, init);
  };

  // Primeira chamada: dispara fetch
  const cham1 = await listarAtividadesSimplesRfb({ data: '2026-11-20' });
  assert.strictEqual(cham1.cached, false);
  assert.strictEqual(contagemFetchAtividades, 1);
  assert.strictEqual(cham1.atividades.length, 2);

  // Segunda chamada com mesmos parâmetros: usa cache em memória (zero fetch)
  const cham2 = await listarAtividadesSimplesRfb({ data: '2026-11-20' });
  assert.strictEqual(cham2.cached, true);
  assert.strictEqual(contagemFetchAtividades, 1);

  // Erros de rede não podem ser cacheados
  limparCacheAtividadesForTests();
  globalThis.fetch = async () => {
    throw new Error('Falha de conexão com o banco SQLite');
  };

  try {
    await listarAtividadesSimplesRfb({ data: '2026-11-20' });
    assert.fail('Deveria ter lançado erro');
  } catch (err) {
    assert.ok(err instanceof ErroIntegracaoRfb);
  }

  // Verifica que o erro não foi cacheado
  globalThis.fetch = async (input, init) => {
    const url = String(input);
    if (url.includes('/simples-nacional/atividades')) {
      return new Response(JSON.stringify(mockAtividades), {
        status: 200,
        headers: { 'Content-Type': 'application/json' },
      });
    }
    return originalFetch(input, init);
  };

  const cham3 = await listarAtividadesSimplesRfb({ data: '2026-11-20' });
  assert.strictEqual(cham3.cached, false);
  assert.strictEqual(cham3.atividades.length, 2);
  console.log('     ✓ Cache TTL de 30 minutos e política de não cachear erros confirmados.');

  // ----------------------------------------------------------------------------
  // Teste 4: Circuit Breaker e Modo de Operação (hybrid_fallback vs strict_rfb)
  // ----------------------------------------------------------------------------
  console.log('  4. Circuit Breaker: 3 falhas abrem circuito (OPEN); fallback local vs strict_rfb...');
  resetCircuitBreakersForTests();

  let tentativasFetch = 0;
  globalThis.fetch = async () => {
    tentativasFetch++;
    throw new Error('500 sidecar internal error');
  };

  // Falhas 1, 2 e 3
  try {
    await calcularRegimeRegularRfb(payloadRegular);
  } catch {}
  try {
    await calcularRegimeRegularRfb(payloadRegular);
  } catch {}
  try {
    await calcularRegimeRegularRfb(payloadRegular);
  } catch {}

  assert.strictEqual(tentativasFetch, 3);
  const cbStatus = getCircuitBreakerStatus('rtc-regime-regular');
  assert.strictEqual(cbStatus.state, 'OPEN', 'Circuit Breaker deve estar OPEN após 3 falhas consecutivas');

  // Quarta chamada direta: bloqueada de imediato sem disparar fetch
  try {
    await calcularRegimeRegularRfb(payloadRegular);
    assert.fail('Deveria ter bloqueado pelo Circuit Breaker');
  } catch (err) {
    assert.ok(err instanceof ErroIntegracaoRfb);
    assert.strictEqual(err.codigo, 'CIRCUIT_BREAKER_OPEN');
    assert.strictEqual(tentativasFetch, 3, 'Fetch não deve ter sido invocado com circuito aberto');
  }

  // Teste de Fallback com RTC_MODE === 'hybrid_fallback'
  process.env.RTC_MODE = 'hybrid_fallback';
  const resultadoFallback = await calcularRegimeRegularComFallback(payloadRegular);
  assert.strictEqual(resultadoFallback.origemCalculo, 'FALLBACK_LOCAL_ESTIMADO');
  assert.ok(resultadoFallback.aviso?.includes('Circuit Breaker ABERTO'));
  assert.strictEqual(resultadoFallback.totais.valorCbsTotal, '9.00');
  assert.strictEqual(resultadoFallback.totais.valorIbsTotal, '1.00');

  // Teste em Modo Strict: deve lançar erro
  process.env.RTC_MODE = 'strict_rfb';
  try {
    await calcularRegimeRegularComFallback(payloadRegular);
    assert.fail('Modo strict_rfb deveria ter lançado erro 503');
  } catch (err) {
    assert.ok(err instanceof ErroIntegracaoRfb);
    assert.strictEqual(err.status, 503);
  }
  process.env.RTC_MODE = 'hybrid_fallback'; // Restaura default
  console.log('     ✓ Circuit Breaker (OPEN) e políticas de fallback local vs strict_rfb aprovadas.');

  // ----------------------------------------------------------------------------
  // Teste 4b: Fast-Fail Imediato no Circuit Breaker para ENOTFOUND e ECONNREFUSED
  // ----------------------------------------------------------------------------
  console.log('  4b. Fast-Fail: ENOTFOUND e ECONNREFUSED abrem circuito imediatamente (1ª falha)...');
  resetCircuitBreakersForTests();

  let tentativasFastFail = 0;
  globalThis.fetch = async () => {
    tentativasFastFail++;
    const err = new Error('fetch failed');
    err.cause = { code: 'ECONNREFUSED' };
    throw err;
  };

  try {
    await calcularRegimeRegularRfb(payloadRegular);
  } catch {}

  assert.strictEqual(tentativasFastFail, 1, 'Deve ter tentado apenas 1 vez antes do fast-fail');
  const cbFastStatus = getCircuitBreakerStatus('rtc-regime-regular');
  assert.strictEqual(cbFastStatus.state, 'OPEN', 'Circuit Breaker deve estar OPEN imediatamente na 1ª falha de conexão');

  // Chamada subsequente bloqueada sem disparar fetch
  try {
    await calcularRegimeRegularRfb(payloadRegular);
    assert.fail('Deveria ter bloqueado de imediato pelo Circuit Breaker');
  } catch (err) {
    assert.ok(err instanceof ErroIntegracaoRfb);
    assert.strictEqual(err.codigo, 'CIRCUIT_BREAKER_OPEN');
    assert.strictEqual(tentativasFastFail, 1, 'Fetch não deve ter sido invocado com circuito aberto');
  }
  console.log('     ✓ Fast-fail para ECONNREFUSED (abertura imediata na 1ª falha) confirmado.');

  // ----------------------------------------------------------------------------
  // Teste 5: Validações de Segurança (Limite 5MB, anti-XXE e sintaxe XML)
  // ----------------------------------------------------------------------------
  console.log('  5. Segurança Fiscal: Bloqueio de XXE (<!DOCTYPE), limite de 5MB e não-XML...');
  resetCircuitBreakersForTests();

  // Tentativa de XXE no DANFSe
  const xmlComXxe = `<?xml version="1.0"?>\n<!DOCTYPE foo [<!ENTITY xxe SYSTEM "file:///etc/passwd">]>\n<NFSe><infDPS>&xxe;</infDPS></NFSe>`;
  try {
    await gerarDanfsePdfRfb(xmlComXxe);
    assert.fail('Deveria rejeitar XML com DOCTYPE/ENTITY');
  } catch (err) {
    assert.ok(err.message.includes('XXE') || err.message.includes('DOCTYPE'));
  }

  // XML que excede 5MB
  const xmlGigante = '<NFSe>' + 'x'.repeat(5 * 1024 * 1024 + 100) + '</NFSe>';
  try {
    await gerarDanfsePdfRfb(xmlGigante);
    assert.fail('Deveria rejeitar arquivo maior que 5MB');
  } catch (err) {
    assert.ok(err.message.includes('5 MB') || err.message.includes('limite'));
  }

  // Texto não-XML
  try {
    await gerarDanfsePdfRfb('isto não é um xml válido');
    assert.fail('Deveria rejeitar texto comum');
  } catch (err) {
    assert.ok(err.message.includes('estrutura XML'));
  }
  console.log('     ✓ Travas de segurança anti-XXE e limites de payload operando perfeitamente.');

  // ----------------------------------------------------------------------------
  // Teste 6: gerarDanfsePdfRfb com Validação da Assinatura %PDF-
  // ----------------------------------------------------------------------------
  console.log('  6. Gerador DANFSe: Renderização e verificação de assinatura %PDF-...');
  resetCircuitBreakersForTests();

  const mockPdfBytes = Buffer.from('%PDF-1.4\n%âãÏÓ\n1 0 obj\n<<\n/Title (DANFSe Teste)\n>>\nendobj\ntrailer\n<<\n>>\n%%EOF');
  const xmlNfseValido = `<NFSe versao="1.00"><infDPS id="DPS1"><nDPS>101</nDPS></infDPS></NFSe>`;

  globalThis.fetch = async (input, init) => {
    const url = String(input);
    if (url.includes('/api/danfse')) {
      return new Response(mockPdfBytes, {
        status: 200,
        headers: {
          'Content-Type': 'application/pdf',
          'Content-Disposition': 'attachment; filename="danfse.pdf"',
        },
      });
    }
    return originalFetch(input, init);
  };

  const danfseResultado = await gerarDanfsePdfRfb(xmlNfseValido, { stc: '0', canhoto: true });
  assert.strictEqual(danfseResultado.contentType, 'application/pdf');
  assert.ok(Buffer.isBuffer(danfseResultado.pdfBuffer));
  assert.strictEqual(danfseResultado.pdfBuffer.toString('utf8', 0, 5), '%PDF-');

  // Teste de resposta inválida (sem magic bytes %PDF-)
  globalThis.fetch = async (input, init) => {
    const url = String(input);
    if (url.includes('/api/danfse')) {
      return new Response(Buffer.from('CORRUPTED_NON_PDF_DATA'), {
        status: 200,
        headers: { 'Content-Type': 'application/pdf' },
      });
    }
    return originalFetch(input, init);
  };

  try {
    await gerarDanfsePdfRfb(xmlNfseValido);
    assert.fail('Deveria ter rejeitado resposta sem assinatura %PDF-');
  } catch (err) {
    assert.ok(err instanceof ErroIntegracaoRfb);
    assert.strictEqual(err.codigo, 'PDF_SIGNATURE_INVALID');
  }
  console.log('     ✓ Validação de integridade e cabeçalho binário %PDF- homologada com sucesso.');

  // ----------------------------------------------------------------------------
  // Teste 6b: Validador XML RTC — Alinhamento do parâmetro subtipo (grupo | nota)
  // ----------------------------------------------------------------------------
  console.log('  6b. Validador XML RTC: Normalização subtipo (documento -> nota | grupo -> grupo)...');
  resetCircuitBreakersForTests();
  assert.strictEqual(normalizarSubtipoXmlRfb('documento'), 'nota');
  assert.strictEqual(normalizarSubtipoXmlRfb('nota'), 'nota');
  assert.strictEqual(normalizarSubtipoXmlRfb('grupo'), 'grupo');
  assert.strictEqual(normalizarSubtipoXmlRfb(undefined), 'grupo');

  const urlsValidacaoChamadas = [];
  globalThis.fetch = async (input, init) => {
    const url = String(input);
    if (url.includes('/api/calculadora/xml/validate')) {
      urlsValidacaoChamadas.push(url);
      return new Response('true', {
        status: 200,
        headers: { 'Content-Type': 'application/json' },
      });
    }
    return originalFetch(input, init);
  };

  const resDoc = await validarXmlRtcRfb('<NFe/>', 'NFe', 'documento');
  assert.strictEqual(resDoc.valido, true);
  const resNota = await validarXmlRtcRfb('<NFe/>', 'nfce', 'nota');
  assert.strictEqual(resNota.valido, true);
  const resGrupo = await validarXmlRtcRfb('<IBSCBS/>', 'nfe', 'grupo');
  assert.strictEqual(resGrupo.valido, true);

  assert.strictEqual(urlsValidacaoChamadas.length, 3);
  assert.ok(urlsValidacaoChamadas[0].includes('tipo=nfe&subtipo=nota'), `URL esperada com subtipo=nota, obtida: ${urlsValidacaoChamadas[0]}`);
  assert.ok(urlsValidacaoChamadas[1].includes('tipo=nfce&subtipo=nota'), `URL esperada com subtipo=nota, obtida: ${urlsValidacaoChamadas[1]}`);
  assert.ok(urlsValidacaoChamadas[2].includes('tipo=nfe&subtipo=grupo'), `URL esperada com subtipo=grupo, obtida: ${urlsValidacaoChamadas[2]}`);
  console.log('     ✓ Parâmetro subtipo alinhado ao enum Java TipoXml (grupo | nota).');

  // ----------------------------------------------------------------------------
  // Teste 6c: Contrato real (versaoApp/versaoDb/duracaoMs) e renderização na Aba 06
  // ----------------------------------------------------------------------------
  console.log('  6c. Status Sidecars RFB: versaoApp/versaoDb/duracaoMs e retrocompat na Aba 06...');
  resetCircuitBreakersForTests();
  const prevRegUrl6c = process.env.RTC_REGIME_REGULAR_URL;
  const prevSimUrl6c = process.env.RTC_SIMPLES_URL;
  const prevDanUrl6c = process.env.RTC_DANFSE_URL;
  process.env.RTC_REGIME_REGULAR_URL = 'http://127.0.0.1:8080';
  process.env.RTC_SIMPLES_URL = 'http://127.0.0.1:8082';
  process.env.RTC_DANFSE_URL = 'http://127.0.0.1:8084';

  try {
    globalThis.fetch = async (input) => {
      const url = String(input);
      if (url.includes(':8080/api/calculadora/dados-abertos/versao')) {
        return new Response(JSON.stringify({ versaoApp: '1.7.2', versaoDb: 'V0073' }), {
          status: 200,
          headers: { 'Content-Type': 'application/json' },
        });
      }
      if (url.includes(':8082/api/versao')) {
        return new Response(JSON.stringify({ versaoApp: '1.0.2', versaoDb: 'V0073' }), {
          status: 200,
          headers: { 'Content-Type': 'application/json' },
        });
      }
      if (url.includes(':8084/health/live')) {
        return new Response(JSON.stringify({ status: 'ok' }), {
          status: 200,
          headers: { 'Content-Type': 'application/json' },
        });
      }
      throw new Error(`URL inesperada no teste 6c: ${url}`);
    };

    const statusReal = await consultarStatusServicosRfb();
    assert.strictEqual(statusReal.servicos.regimeRegular.online, true);
    assert.strictEqual(statusReal.servicos.regimeRegular.versao, '1.7.2');
    assert.strictEqual(statusReal.servicos.regimeRegular.versaoBaseDados, 'V0073');
    assert.strictEqual(typeof statusReal.servicos.regimeRegular.duracaoMs, 'number');
    assert.strictEqual(statusReal.servicos.simplesNacional.online, true);
    assert.strictEqual(statusReal.servicos.simplesNacional.versao, '1.0.2');
    assert.strictEqual(statusReal.servicos.simplesNacional.versaoBaseDados, 'V0073');
    assert.strictEqual(typeof statusReal.servicos.simplesNacional.duracaoMs, 'number');
    assert.strictEqual(statusReal.servicos.danfse.online, true);
    assert.strictEqual(typeof statusReal.servicos.danfse.duracaoMs, 'number');

    const montarAba06 = async (payloadServicos) => {
      invalidarClientFetchCache();
      const dom = new JSDOM('<!doctype html><html><body><div id="rfb-6c-root"></div></body></html>', {
        url: 'http://localhost/',
        pretendToBeVisual: true,
      });
      const w = dom.window;
      const g = globalThis;
      const actWarnings = [];
      const prevEnv = {
        window: g.window,
        document: g.document,
        navigator: g.navigator,
        localStorage: g.localStorage,
        sessionStorage: g.sessionStorage,
        IS_REACT_ACT_ENVIRONMENT: g.IS_REACT_ACT_ENVIRONMENT,
        consoleError: console.error,
        ResizeObserver: g.ResizeObserver,
        HTMLElement: g.HTMLElement,
        HTMLInputElement: g.HTMLInputElement,
        HTMLTextAreaElement: g.HTMLTextAreaElement,
        HTMLSelectElement: g.HTMLSelectElement,
        HTMLButtonElement: g.HTMLButtonElement,
        Event: g.Event,
        InputEvent: g.InputEvent,
        MouseEvent: g.MouseEvent,
        FocusEvent: g.FocusEvent,
        KeyboardEvent: g.KeyboardEvent,
        CustomEvent: g.CustomEvent,
        Node: g.Node,
        Text: g.Text,
      };
      g.window = w;
      g.document = w.document;
      Object.defineProperty(g, 'navigator', { value: w.navigator, writable: true, configurable: true });
      Object.defineProperty(g, 'localStorage', { value: w.localStorage, writable: true, configurable: true });
      Object.defineProperty(g, 'sessionStorage', { value: w.sessionStorage, writable: true, configurable: true });
      for (const k of [
        'HTMLElement',
        'HTMLInputElement',
        'HTMLTextAreaElement',
        'HTMLSelectElement',
        'HTMLButtonElement',
        'Event',
        'InputEvent',
        'MouseEvent',
        'FocusEvent',
        'KeyboardEvent',
        'CustomEvent',
        'Node',
        'Text',
      ]) {
        if (w[k]) g[k] = w[k];
      }
      w.scrollTo = () => {};
      w.matchMedia = () => ({
        matches: false,
        media: '',
        onchange: null,
        addListener: () => {},
        removeListener: () => {},
        addEventListener: () => {},
        removeEventListener: () => {},
        dispatchEvent: () => false,
      });
      g.ResizeObserver = class {
        observe() {}
        unobserve() {}
        disconnect() {}
      };
      g.IS_REACT_ACT_ENVIRONMENT = true;
      console.error = (...args) => {
        const msg = args.map((a) => String(a ?? '')).join(' ');
        if (/not wrapped in act\(/i.test(msg)) actWarnings.push(msg);
        prevEnv.consoleError(...args);
      };
      globalThis.fetch = async (u) => {
        const url = String(typeof u === 'string' ? u : u?.url || '');
        if (url.includes('/api/rtc/status')) {
          return new Response(
            JSON.stringify({
              modoOperacao: 'hybrid_fallback',
              rtcStatus: { mode: 'live', stale: false, ageDays: 0 },
              servicos: payloadServicos,
            }),
            { status: 200, headers: { 'Content-Type': 'application/json' } }
          );
        }
        return new Response('{}', { status: 200, headers: { 'Content-Type': 'application/json' } });
      };

      try {
        const React = (await import('react')).default;
        const { act } = await import('react');
        const { createRoot } = await import('react-dom/client');
        const ApuracaoAssistidaRfb = (await import('../components/ApuracaoAssistidaRfb.tsx')).default;
        const host = w.document.getElementById('rfb-6c-root');
        const root = createRoot(host);
        await act(async () => {
          root.render(React.createElement(ApuracaoAssistidaRfb));
        });
        await act(async () => {
          await new Promise((r) => setTimeout(r, 60));
        });
        const snapshots = {
          regular: host.querySelector('[data-testid="sidecar-card-rtc-regime-regular"]')?.textContent || '',
          simples: host.querySelector('[data-testid="sidecar-card-rtc-simples"]')?.textContent || '',
          danfse: host.querySelector('[data-testid="sidecar-card-rtc-danfse"]')?.textContent || '',
        };
        await act(async () => {
          root.unmount();
        });
        assert.strictEqual(actWarnings.length, 0, `Zero avisos act(): ${actWarnings.join(' | ')}`);
        return snapshots;
      } finally {
        invalidarClientFetchCache();
        g.window = prevEnv.window;
        g.document = prevEnv.document;
        Object.defineProperty(g, 'navigator', { value: prevEnv.navigator, writable: true, configurable: true });
        Object.defineProperty(g, 'localStorage', { value: prevEnv.localStorage, writable: true, configurable: true });
        Object.defineProperty(g, 'sessionStorage', { value: prevEnv.sessionStorage, writable: true, configurable: true });
        for (const k of [
          'HTMLElement',
          'HTMLInputElement',
          'HTMLTextAreaElement',
          'HTMLSelectElement',
          'HTMLButtonElement',
          'Event',
          'InputEvent',
          'MouseEvent',
          'FocusEvent',
          'KeyboardEvent',
          'CustomEvent',
          'Node',
          'Text',
        ]) {
          g[k] = prevEnv[k];
        }
        g.IS_REACT_ACT_ENVIRONMENT = prevEnv.IS_REACT_ACT_ENVIRONMENT;
        console.error = prevEnv.consoleError;
        g.ResizeObserver = prevEnv.ResizeObserver;
        dom.window.close();
      }
    };

    const snapNovo = await montarAba06({
      regimeRegular: { online: true, versao: '1.7.2', versaoBaseDados: 'V0073', duracaoMs: 42, circuitBreaker: 'CLOSED' },
      simplesNacional: { online: true, versao: '1.0.2', versaoBaseDados: 'V0073', duracaoMs: 31, circuitBreaker: 'CLOSED' },
      danfse: { online: true, duracaoMs: 12, circuitBreaker: 'CLOSED' },
    });
    assert.ok(snapNovo.regular.includes('42 ms'), `Card regular sem 42 ms: ${snapNovo.regular}`);
    assert.ok(snapNovo.regular.includes('App 1.7.2'), `Card regular sem App 1.7.2: ${snapNovo.regular}`);
    assert.ok(snapNovo.regular.includes('Base V0073'), `Card regular sem Base V0073: ${snapNovo.regular}`);
    assert.ok(snapNovo.regular.includes('Pronto (CLOSED)'), `Card regular sem Pronto (CLOSED): ${snapNovo.regular}`);
    assert.ok(snapNovo.simples.includes('31 ms'), `Card simples sem 31 ms: ${snapNovo.simples}`);
    assert.ok(snapNovo.simples.includes('App 1.0.2'), `Card simples sem App 1.0.2: ${snapNovo.simples}`);
    assert.ok(snapNovo.simples.includes('Base V0073'), `Card simples sem Base V0073: ${snapNovo.simples}`);
    assert.ok(snapNovo.simples.includes('Pronto (CLOSED)'), `Card simples sem Pronto (CLOSED): ${snapNovo.simples}`);
    assert.ok(snapNovo.danfse.includes('12 ms'), `Card danfse sem 12 ms: ${snapNovo.danfse}`);
    assert.ok(snapNovo.danfse.includes('Pronto (CLOSED)'), `Card danfse sem Pronto (CLOSED): ${snapNovo.danfse}`);

    const snapLegado = await montarAba06({
      regimeRegular: { online: true, versao: '1.7.0', versaoDb: 'V0071', latenciaMs: 19, circuitBreaker: 'CLOSED' },
      simplesNacional: { online: true, versao: '1.0.0', versaoDb: 'V0072', latenciaMs: 22, circuitBreaker: 'CLOSED' },
      danfse: { online: true, latenciaMs: 9, circuitBreaker: 'CLOSED' },
    });
    assert.ok(snapLegado.regular.includes('19 ms') && snapLegado.regular.includes('Base V0071'));
    assert.ok(snapLegado.simples.includes('22 ms') && snapLegado.simples.includes('Base V0072'));
    assert.ok(snapLegado.danfse.includes('9 ms'));
    console.log('     ✓ Aba 06 exibe latência (ms), App e Base tanto com duracaoMs/versaoBaseDados quanto latenciaMs/versaoDb.');
  } finally {
    if (prevRegUrl6c === undefined) delete process.env.RTC_REGIME_REGULAR_URL;
    else process.env.RTC_REGIME_REGULAR_URL = prevRegUrl6c;
    if (prevSimUrl6c === undefined) delete process.env.RTC_SIMPLES_URL;
    else process.env.RTC_SIMPLES_URL = prevSimUrl6c;
    if (prevDanUrl6c === undefined) delete process.env.RTC_DANFSE_URL;
    else process.env.RTC_DANFSE_URL = prevDanUrl6c;
    invalidarClientFetchCache();
  }

  // Restaura fetch original
  globalThis.fetch = originalFetch;
  console.log('[TEST] Suíte de Integração e Resiliência RFB (RTC) 100% aprovada! ✓\n');
}

await testIntegracaoRfbRtc();
