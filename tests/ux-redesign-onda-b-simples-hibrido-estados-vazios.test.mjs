import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';

const rootDir = process.cwd();
const read = (rel) => fs.readFileSync(path.join(rootDir, rel), 'utf8');

test('Onda B — Task B1: Unificação dos 7 pontos do Simples Híbrido', async (t) => {
  await t.test('B1.1 CadastroEmpresas expõe checkbox Simples Híbrido na Nova Empresa e fora de minLevel="senior" no Novo Perfil', () => {
    const src = read('components/CadastroEmpresas.tsx');

    // Nova Empresa deve ter o checkbox ligado ao estado real perfilSimplesHibrido2027
    assert.ok(
      src.includes('id="formSimplesHibrido2027"') && src.includes('formSimplesHibrido2027'),
      'Formulário de Nova Empresa deve expor checkbox id="formSimplesHibrido2027" com estado separado formSimplesHibrido2027'
    );
    assert.ok(
      src.includes('setPerfilSimplesHibrido2027(false)'),
      'handleAdicionarPerfil deve resetar perfilSimplesHibrido2027 após salvar'
    );
    assert.ok(
      src.includes('Simples Híbrido 2027 (IBS/CBS por fora)'),
      'Deve exibir rótulo claro Simples Híbrido 2027 (IBS/CBS por fora)'
    );

    // No formulário de Novo Perfil, o checkbox NÃO pode ficar dentro de sec-perfil-avancado (minLevel="senior")
    const secStart = src.indexOf('id="sec-perfil-avancado"');
    const secEnd = src.indexOf('</ProgressiveSection>', secStart);
    assert.ok(secStart > -1 && secEnd > secStart, 'Deve manter ProgressiveSection sec-perfil-avancado');
    const dentroSecAvancada = src.slice(secStart, secEnd);
    assert.ok(
      !dentroSecAvancada.includes('setPerfilSimplesHibrido2027'),
      'Checkbox de Simples Híbrido no Novo Perfil deve ficar FORA de sec-perfil-avancado (minLevel="senior")'
    );
    assert.ok(
      !dentroSecAvancada.includes('Simples Híbrido'),
      'sec-perfil-avancado não deve conter menção residual a Simples Híbrido'
    );
    assert.ok(
      src.includes('id="perfilSimplesHibrido2027"'),
      'Novo Perfil deve expor checkbox id="perfilSimplesHibrido2027" acessível em todos os níveis'
    );
  });

  await t.test('B1.2 AuditoriaEntrada e AuditoriaUploadPanel consomem contextoTemporal e incluem Simples Híbrido', () => {
    const audSrc = read('components/AuditoriaEntrada.tsx');
    const upSrc = read('components/auditoria/AuditoriaUploadPanel.tsx');

    assert.ok(
      audSrc.includes('contextoTemporal') && audSrc.includes('useEmpresaAtiva()'),
      'AuditoriaEntrada deve consumir contextoTemporal de useEmpresaAtiva()'
    );
    assert.ok(
      audSrc.includes('simplesOptanteHibrido2027'),
      'AuditoriaEntrada deve respeitar simplesOptanteHibrido2027 na sincronização de regime'
    );
    assert.ok(
      audSrc.includes("'Simples Híbrido'"),
      'AuditoriaEntrada deve mapear empresa híbrida para Simples Híbrido (sem achatar em 3 strings)'
    );

    assert.ok(
      upSrc.includes("value: 'Simples Híbrido'"),
      'REGIME_OPCOES de AuditoriaUploadPanel deve incluir Simples Híbrido'
    );
    assert.ok(
      upSrc.includes('<option value="Simples Híbrido">'),
      'Select de regime pós-XML (contexto_pr) deve incluir opção Simples Híbrido'
    );
  });

  await t.test('B1.3 ParametrizacaoERP distingue simples_hibrido do Simples tradicional (DAS)', () => {
    const src = read('components/ParametrizacaoERP.tsx');
    assert.ok(
      src.includes('ehSimplesHibridoRegime') || src.includes('simples_hibrido'),
      'ParametrizacaoERP deve distinguir simples_hibrido de simples tradicional'
    );
    assert.ok(
      src.includes('Simples Híbrido (IBS/CBS por fora)'),
      'ParametrizacaoERP deve exibir rótulo Simples Híbrido (IBS/CBS por fora)'
    );
    // Não deve forçar CST PIS/COFINS 49 para todo Simples sem excluir híbrido
    assert.ok(
      !src.includes("cstPis: ehSimplesNacionalRegime(data.regime) ? '49'"),
      'ParametrizacaoERP não deve forçar CST PIS 49 para Simples Híbrido'
    );
  });

  await t.test('B1.4 ParametrizarCenarioFormCard e parametrizar-helpers exibem Simples Híbrido no badge, status e select expandido', () => {
    const helpersSrc = read('components/parametrizar/parametrizar-helpers.ts');
    const cardSrc = read('components/parametrizar/ParametrizarCenarioFormCard.tsx');

    assert.ok(
      helpersSrc.includes('obterRotuloRegimeResumo'),
      'parametrizar-helpers deve exportar obterRotuloRegimeResumo'
    );
    assert.ok(
      helpersSrc.includes('Simples Híbrido (CRT 1 · IBS/CBS por fora)'),
      'Helper deve retornar Simples Híbrido (CRT 1 · IBS/CBS por fora)'
    );

    assert.ok(
      cardSrc.includes('obterRotuloRegimeResumo(ctx.regime, ctx.regApIBSCBSSN)'),
      'ParametrizarCenarioFormCard deve usar obterRotuloRegimeResumo no badge e linha de status'
    );
    // Select expandido de regime tributário deve ter simples_hibrido
    const idxFormSelect = cardSrc.indexOf('Regime tributário');
    assert.ok(idxFormSelect > -1, 'Select expandido Regime tributário deve existir');
    const trechoSelect = cardSrc.slice(idxFormSelect, idxFormSelect + 900);
    assert.ok(
      trechoSelect.includes('value="simples_hibrido"'),
      'Select expandido de regime tributário deve incluir opção simples_hibrido'
    );
  });

  await t.test('B1.5 Classificar inclui opção simples_hibrido e sincroniza com perfil híbrido', () => {
    const src = read('components/Classificar.tsx');
    assert.ok(
      src.includes('<option value="simples_hibrido">Simples Híbrido (IBS/CBS por fora)</option>'),
      'Classificar.tsx deve incluir opção simples_hibrido no select id="rg"'
    );
    assert.ok(
      src.includes('simplesOptanteHibrido2027') &&
        src.includes('SIMPLES_HIBRIDO') &&
        src.includes('SN_HIBRIDO'),
      'Classificar.tsx deve mapear simplesOptanteHibrido2027 / SIMPLES_HIBRIDO / SN_HIBRIDO no useEffect'
    );
  });

  await t.test('B1.6 ApuracaoAssistidaRfb e EstoqueConfiguracaoPanel alinham rótulo Simples Híbrido', () => {
    const rfbSrc = read('components/ApuracaoAssistidaRfb.tsx');
    const estSrc = read('components/estoque-cbs/EstoqueConfiguracaoPanel.tsx');

    assert.ok(
      rfbSrc.includes('Simples Híbrido — IBS/CBS por fora'),
      'ApuracaoAssistidaRfb deve alinhar rótulo sem parênteses aninhados'
    );
    assert.ok(
      estSrc.includes('Simples Híbrido (IBS/CBS por fora)'),
      'EstoqueConfiguracaoPanel deve alinhar rótulo para Simples Híbrido (IBS/CBS por fora)'
    );
  });

  await t.test('B1.8 Fix-loop rodada 1: Important #1–#4 (ehSimplesCrt1SemHibrido, deps Classificar, guard baseEhSimples, default 2027 e alíquotas)', () => {
    const audSrc = read('components/AuditoriaEntrada.tsx');
    assert.ok(
      !audSrc.includes('cstPisCofinsEntrada: ehSimplesNacionalRegime(') &&
        !audSrc.includes('const ehSn = ehSimplesNacionalRegime('),
      'AuditoriaEntrada deve usar ehSimplesCrt1SemHibrido para CST PIS/COFINS (Important #1)'
    );
    assert.ok(
      audSrc.includes('baseEhSimples'),
      'AuditoriaEntrada deve validar regime base Simples antes de promover Simples Híbrido (Important #3)'
    );
    assert.ok(
      audSrc.includes('useState<number>(2027)'),
      'AuditoriaEntrada deve iniciar anoCalendarioGlobal em 2027 (Important #4)'
    );

    const clsSrc = read('components/Classificar.tsx');
    const relatorioCallbacks = [
      ...clsSrc.matchAll(/abrirModalRelatorio(?:Padrao|Detalhado)\s*=\s*useCallback\([\s\S]*?\},\s*\[([^\]]+)\]\)/g),
    ];
    assert.equal(
      relatorioCallbacks.length,
      2,
      'Classificar deve declarar os 2 callbacks de relatório (abrirModalRelatorioPadrao e abrirModalRelatorioDetalhado)'
    );
    const depsEsperadas = [
      'aiResult',
      'res',
      'empresaAtiva',
      'regime',
      'ehSimplesTradicional',
      'regimeLabelErp',
      'anoCalendario',
      'aliqCbsRef',
      'aliqIbsRef',
      'ufO',
      'ufD',
      'operacao',
      'finalidade',
      'texto',
    ];
    for (const match of relatorioCallbacks) {
      const deps = match[1].split(',').map((d) => d.trim());
      for (const dep of depsEsperadas) {
        assert.ok(
          deps.includes(dep),
          `Classificar deve incluir ${dep} nos deps dos callbacks de relatório (Important #2)`
        );
      }
    }
    assert.ok(
      clsSrc.includes('baseEhSimples'),
      'Classificar deve validar regime base Simples antes de promover Simples Híbrido (Important #3)'
    );
    assert.ok(
      clsSrc.includes('useState<number>(2027)') && clsSrc.includes("anoCalendario === 2026 ? '0.90' : '10.40'"),
      'Classificar deve iniciar anoCalendario em 2027 e derivar CBS dinamicamente (Important #4)'
    );

    const pageSrc = read('app/page.tsx');
    assert.ok(
      pageSrc.includes('baseEhSimples'),
      'app/page.tsx deve validar regime base Simples antes de promover Simples Híbrido (Important #3)'
    );
    assert.ok(
      !pageSrc.includes('aria-label="Ano-Calendário global"'),
      'app/page.tsx não deve ter aria-label redundante com label htmlFor="global-ano-calendario"'
    );

    const loteSrc = read('components/Lote.tsx');
    assert.ok(
      loteSrc.includes('useState<2026 | 2027 | 2029 | 2033>(2027)'),
      'Lote deve iniciar anoCalendario em 2027 (Important #4)'
    );
    assert.ok(
      loteSrc.includes('CSV/TSV/TXT') && loteSrc.includes('no campo abaixo'),
      'Lote onboarding deve dizer CSV/TSV/TXT e no campo abaixo'
    );

    const paramHookSrc = read('components/parametrizar/useParametrizarEstado.ts');
    assert.ok(
      paramHookSrc.includes('anoReforma: 2027'),
      'useParametrizarEstado deve iniciar anoReforma em 2027 (Important #4)'
    );

    const paramCardSrc = read('components/parametrizar/ParametrizarCenarioFormCard.tsx');
    assert.ok(
      paramCardSrc.includes('value="2029"') && paramCardSrc.includes('value="2033"'),
      'ParametrizarCenarioFormCard deve incluir 2029 e 2033 no select Ano base'
    );
  });

  await t.test('B1.7 Fronteira DEP-1: zero imports node:* nos componentes alterados', () => {
    const arquivos = [
      'components/CadastroEmpresas.tsx',
      'components/AuditoriaEntrada.tsx',
      'components/auditoria/AuditoriaUploadPanel.tsx',
      'components/ParametrizacaoERP.tsx',
      'components/parametrizar/ParametrizarCenarioFormCard.tsx',
      'components/parametrizar/parametrizar-helpers.ts',
      'components/Classificar.tsx',
      'components/ApuracaoAssistidaRfb.tsx',
      'components/estoque-cbs/EstoqueConfiguracaoPanel.tsx',
      'components/Reforma.tsx',
      'components/Lote.tsx',
      'components/Precificar.tsx',
      'components/Parametrizar.tsx',
      'components/parametrizar/useParametrizarEstado.ts',
    ];
    for (const rel of arquivos) {
      const src = read(rel);
      assert.ok(!/from\s+['"]node:/.test(src), `${rel} não pode importar node:* (DEP-1)`);
    }
  });
});

test('Onda B — Task B2: Ano-Calendário global, Reforma real e Estados Vazios Educativos', async (t) => {
  await t.test('B2.1 app/page.tsx só exibe ano no badge Simples Híbrido quando anoCalendario >= 2027 (Minor #9)', () => {
    const src = read('app/page.tsx');
    assert.ok(
      src.includes('anoCalendario >= 2027') && src.includes('opção 2027+'),
      'app/page.tsx deve exibir "Simples Híbrido (opção 2027+)" quando anoCalendario === 2026'
    );
  });

  await t.test('B2.2 AuditoriaEntrada, Lote, Parametrizar e Classificar reagem ao evento ano_calendario_global_changed', () => {
    for (const rel of [
      'components/AuditoriaEntrada.tsx',
      'components/Lote.tsx',
      'components/parametrizar/useParametrizarEstado.ts',
      'components/Classificar.tsx',
    ]) {
      const src = read(rel);
      assert.ok(
        src.includes('ano_calendario_global_changed'),
        `${rel} deve ouvir evento ano_calendario_global_changed`
      );
      assert.ok(
        src.includes('portela_ano_calendario_v1'),
        `${rel} deve ler localStorage['portela_ano_calendario_v1'] em useEffect`
      );
    }
  });

  await t.test('B2.3 Reforma.tsx não contém proporções hardcoded 70/20/10', () => {
    const src = read('components/Reforma.tsx');
    assert.ok(
      !(/regularPct\s*:\s*70[\s\S]{0,60}warningPct\s*:\s*20[\s\S]{0,60}riskPct\s*:\s*10/.test(src)),
      'Reforma.tsx não deve conter regularPct: 70, warningPct: 20, riskPct: 10 hardcoded'
    );
  });

  await t.test('B2.4 Lote.tsx exibe onboarding neutro em 3 passos quando vazio sem disparar Incompleto / Ação Necessária', () => {
    const src = read('components/Lote.tsx');
    assert.ok(
      src.includes('1. Enviar planilha CSV/TSV/TXT') &&
        src.includes('2. Revisar divergências NCM/CEST/DEP-6') &&
        src.includes('3. Exportar carga ERP'),
      'Lote.tsx deve exibir card neutro de onboarding em 3 passos quando itens.length === 0'
    );
    assert.ok(
      src.includes("totalItens === 0 ? 'info'") || src.includes('totalItens > 0 ? (taxaProntidao'),
      'KpiStrip de Lote.tsx não deve disparar trafficLight danger quando totalItens === 0'
    );
    assert.ok(
      src.includes("totalItens === 0 ? 'Aguardando lote'"),
      'KpiStrip de Lote.tsx não deve exibir "Incompleto" quando totalItens === 0'
    );
    assert.ok(
      src.includes("totalItens === 0 ? 'Sem pendências'"),
      'KpiStrip de Lote.tsx não deve exibir "Ação Necessária" quando totalItens === 0'
    );
  });

  await t.test('B2.5 Precificar.tsx exibe banner explícito em modo exemplo quando sem NF-e importada', () => {
    const src = read('components/Precificar.tsx');
    const textoSemTags = src.replace(/<[^>]+>/g, '');
    assert.ok(
      textoSemTags.includes('Modo exemplo — importe uma NF-e na Aba 01 ou edite os valores abaixo para simular um item real.'),
      'Precificar.tsx deve exibir banner informativo quando exibir ITEM_PADRAO'
    );
  });

  await t.test('B2.6 Parametrizar exibe aviso de item de exemplo e substitui pela 1ª descrição real ao carregar lote', () => {
    const hookSrc = read('components/parametrizar/useParametrizarEstado.ts');
    const pageSrc = read('components/Parametrizar.tsx');

    assert.ok(
      hookSrc.includes('usandoItemExemplo'),
      'useParametrizarEstado deve expor usandoItemExemplo'
    );
    assert.ok(
      hookSrc.includes('TEXTO_EXEMPLO_PARAMETRIZAR'),
      'useParametrizarEstado deve usar constante TEXTO_EXEMPLO_PARAMETRIZAR para substituir ao carregar lote real'
    );
    assert.ok(
      pageSrc.includes('Item de exemplo para simulação — carregue uma NF-e ou digite seu produto'),
      'Parametrizar.tsx deve exibir aviso discreto quando em modo exemplo'
    );
  });
});
