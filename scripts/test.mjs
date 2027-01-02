/**
 * Roda a suíte sobre o TypeScript REAL do app (lib/*.ts e lib/ai/*.ts),
 * transpilado na hora pelo esbuild e embutido no bundle. Nenhum mock da
 * lógica: são os mesmos módulos que o servidor Next carrega.
 *
 * Correções vs versão anterior:
 *  - inline-ts resolve caminhos físicos absolutos (preserva subdiretório ai/)
 *  - externals expandidos: react, react-dom, pdf-parse, @google/genai, next, next/server
 *  - NextResponse shimado para testes de rotas
 *  - LIBS e shim incluem relatorio-erp
 *  - Todos os arquivos de teste incluídos na fila
 */
import { build, transform } from 'esbuild';
import { spawnSync } from 'node:child_process';
import { readFile, writeFile, rm } from 'node:fs/promises';
import { resolve, dirname, join } from 'node:path';
import { existsSync, statSync } from 'node:fs';

// Raiz absoluta do repositório
const ROOT = resolve(process.cwd());

// Módulos lib/* carregados via ncm:libs (shim virtual)
const LIBS = ['data', 'engine', 'parametrizacao', 'reforma', 'xml', 'marco-legal', 'precificacao', 'relatorio-erp', 'lote-erp'];

/** extrai parseCsv de components/Lote.tsx para '.parse-csv.ts' */
async function ensureParse() {
  const src = await readFile('components/Lote.tsx', 'utf8');
  const a = src.indexOf('function parseCsv');
  const b = src.indexOf('const esc =');
  if (a < 0 || b < 0) throw new Error('não localizei parseCsv em components/Lote.tsx');
  const code = '/** gerado por scripts/test.mjs — espelho direto do componente */\n'
    + 'export ' + src.slice(a, b).replace('async function', 'function');
  await writeFile('.parse-csv.ts', code, 'utf8');
}

/**
 * Plugin inline-ts — transpila imports .ts/.tsx em tempo real,
 * preservando subdiretórios (lib/ai/, app/api/, etc.).
 *
 * Estratégia de resolução (prioridade):
 *  1. Alias @/ → ROOT/
 *  2. Relativo (começa com . ou ..) → resolve a partir do diretório do importador
 *  3. Repo-relativo sem ./ → resolve a partir de ROOT
 *  Tenta .ts e .tsx; ignora módulos node_ / npm (deixa o esbuild tratar como external).
 */
const inlineTs = {
  name: 'inline-ts',
  setup(b) {
    // ───────── onResolve ─────────
    b.onResolve({ filter: /(\.(ts|tsx)$|^@\/)/ }, (args) => {
      let p = args.path;

      // 1. Alias @/ → ROOT/
      if (p.startsWith('@/')) {
        p = join(ROOT, p.slice(2));
      } else if (p.startsWith('.')) {
        // 2. Relativo — resolve a partir do resolveDir (preferido) ou do diretório do importador
        // args.resolveDir é preenchido pelo shim e pelo onLoad que define resolveDir
        const base = args.resolveDir
          || (args.importer && !args.importer.includes(':') ? dirname(args.importer) : ROOT);
        p = resolve(base, p);
      } else if (!p.includes('node_modules') && (p.startsWith('lib/') || p.startsWith('app/') || p.startsWith('components/') || p.startsWith('scripts/'))) {
        // 3. Repo-relativo curto
        p = join(ROOT, p);
      } else {
        // Módulo externo (npm, node:*) → deixar esbuild resolver normalmente
        return undefined;
      }

      // Garante extensão .ts ou .tsx (prioriza arquivos sobre diretórios para evitar EISDIR)
      for (const ext of ['.ts', '.tsx', '/index.ts', '/index.tsx', '']) {
        const candidate = p.endsWith('.ts') || p.endsWith('.tsx') ? p : p + ext;
        if (existsSync(candidate)) {
          try {
            if (statSync(candidate).isFile()) {
              return { path: candidate, namespace: 'ts' };
            }
          } catch {
            // Se falhar stat, continua procurando
          }
        }
      }

      // Fallback: tenta trocar .ts → .tsx
      const asTsx = p.replace(/\.ts$/, '.tsx');
      if (existsSync(asTsx)) return { path: asTsx, namespace: 'ts' };

      return undefined; // deixa esbuild emitir o erro natural
    });

    // ───────── onLoad ─────────
    b.onLoad({ filter: /.*/, namespace: 'ts' }, async (args) => {
      const src = await readFile(args.path, 'utf8');
      const loader = args.path.endsWith('.tsx') ? 'tsx' : 'ts';
      const out = await transform(src, {
        loader,
        format: 'esm',
        target: 'node20',
        ...(loader === 'tsx' ? { jsx: 'automatic' } : {}),
      });
      return { contents: out.code, loader: 'js', resolveDir: dirname(args.path) };
    });
  },
};

/**
 * Shim virtual ncm:libs — expõe todos os módulos lib/ para os testes
 * via: import { mods } from 'ncm:libs'
 */
const shim = {
  name: 'shim',
  setup(b) {
    // ncm:libs
    b.onResolve({ filter: /^ncm:libs$/ }, () => ({ path: 'ncm:libs', namespace: 'shim' }));
    b.onLoad({ filter: /.*/, namespace: 'shim' }, () => ({
      // Usa caminhos relativos simples — o resolveDir aponta para lib/,
      // então inline-ts resolve cada import como lib/<m>.ts a partir de ROOT.
      contents:
        LIBS.map((m, i) => `import * as ns${i} from "./${m}.ts";`).join('\n')
        + `\nexport const mods = { data: ns0, engine: ns1, param: ns2, reforma: ns3, xml: ns4, marco: ns5, preco: ns6, relatorioErp: ns7, loteErp: ns8, 'lote-erp': ns8 };`,
      loader: 'js',
      resolveDir: join(ROOT, 'lib'),
    }));

    // next/server shim — NextResponse mínimo para testes de rotas API
    b.onResolve({ filter: /^next(\/server)?$/ }, (args) => ({
      path: args.path, namespace: 'next-shim',
    }));
    b.onLoad({ filter: /.*/, namespace: 'next-shim' }, () => ({
      contents: `
export class NextResponse extends Response {
  static json(data, init) {
    const body = JSON.stringify(data);
    const headers = new Headers(init?.headers);
    headers.set('content-type', 'application/json');
    return new NextResponse(body, { ...init, headers });
  }
  static redirect(url, init) {
    const status = typeof init === 'number' ? init : init?.status ?? 302;
    return new NextResponse(null, { status, headers: { location: String(url) } });
  }
  static next(init) { return new NextResponse(null, init); }
}
export const NextRequest = Request;
export default { NextResponse, NextRequest };
`,
      loader: 'js',
    }));

    // next/dynamic shim — componente stub para montagem JSDOM de app/page.tsx
    b.onResolve({ filter: /^next\/dynamic$/ }, () => ({
      path: 'next/dynamic', namespace: 'next-dynamic-shim',
    }));
    b.onLoad({ filter: /.*/, namespace: 'next-dynamic-shim' }, () => ({
      contents: `
import React from 'react';
export default function dynamic(_loader, opts) {
  return function DynamicStub(props) {
    return opts?.loading
      ? opts.loading()
      : React.createElement('div', {
          'data-dynamic-stub': '1',
          'data-subaba-inicial': props?.subAbaInicial || '',
        });
  };
}
`,
      loader: 'js',
    }));
  },
};

// ─────────────────────────── FILA DE TESTES ───────────────────────────
// Inclui todos os arquivos de teste existentes.
// Testes que dependem de infra externa (Ollama, GPU) são tolerados com skip
// no próprio arquivo; aqui apenas controlamos quais entram na fila.
const ALL_TESTS = [
  'tests/data.test.mjs',
  'tests/engine.test.mjs',
  'tests/lote.test.mjs',
  'tests/probe.test.mjs',
  'tests/reforma.test.mjs',
  'tests/xml.test.mjs',
  'tests/auditoria.test.mjs',
  'tests/rules-integrity.test.mjs',
  'tests/fiscal.test.mjs',
  'tests/pipeline.test.mjs',
  'tests/versioning.test.mjs',
  'tests/versioning-fallback.test.mjs',
  'tests/versioning-fallback-empty.test.mjs',
  'tests/precificacao.test.mjs',
  'tests/exportacao-precificacao.test.mjs',
  'tests/relatorio-erp.test.mjs',
  'tests/extrator-nfe.test.mjs',
  'tests/extrator-multifonte.test.mjs',
  'tests/tabela-itens-extracao.test.mjs',
  'tests/auditoria-particionada.test.mjs',
  'tests/e2e-auditoria-entrada.test.mjs',
  'tests/classificar-ia-cache.test.mjs',
  'tests/ollama-client.test.mjs',
  'tests/headers.test.mjs',
  'tests/api-security.test.mjs',
  'tests/webhook-e-ponte-erp.test.mjs',
  'tests/deploy-launcher.test.mjs',
  'tests/cfop-resolver.test.mjs',
  'tests/engine-bitemporal.test.mjs',
  'tests/custos-cpc16.test.mjs',
  'tests/matriz-icms-pr.test.mjs',
  'tests/difal-pr.test.mjs',
  'tests/auditoria-difal-entrada.test.mjs',
  'tests/icms-pr-regras.test.mjs',
  'tests/precificacao-dual-stack-2027.test.mjs',
  'tests/credito-tripartido-decimal.test.mjs',
  'tests/rfb-infra-config.test.mjs',
  'tests/integracao-rfb-rtc.test.mjs',
  'tests/persistencia-perfil-bitemporal.test.mjs',
  'tests/orquestrador-fiscal-dag.test.mjs',
  'tests/auditoria-nfse-danfse.test.mjs',
  'tests/paridade-rfb-relatorio.test.mjs',
  'tests/ux-fundacao-componentes.test.mjs',
  'tests/ux-auditoria-entrada-niveis.test.mjs',
  'tests/ux-precificacao-empresas-niveis.test.mjs',
  'tests/ux-classificar-lote-reforma-niveis.test.mjs',
  'tests/ux-release-v7-integridade.test.mjs',
  'tests/difal-demonstrativo-e-fontes.test.mjs',
  'tests/precificacao-persistencia-aliquotas.test.mjs',
  'tests/empresas-persistencia-e-cnpj.test.mjs',
  'tests/pipeline-conformidade-calculos.test.mjs',
  'tests/fluxo-canonico-item-auditado.test.mjs',
  'tests/saneamento-ncm-aderencia.test.mjs',
  'tests/rfb-snapshot-governanca.test.mjs',
  'tests/tabelas-legais-integridade.test.mjs',
  'tests/etapa4-estabilidade-ui-ia-lote.test.mjs',
  'tests/atualizacao-legal-fluxo.test.mjs',
  'tests/de-para-regras.test.mjs',
  'tests/de-para-adaptadores.test.mjs',
  'tests/de-para-relatorios-api.test.mjs',
  'tests/de-para-ui-entrada.test.mjs',
  'tests/de-para-ui-erp-lote.test.mjs',
  'tests/sefa-pr-sync.test.mjs',
  'tests/sugestor-classificacao-v84.test.mjs',
  'tests/persistencia-fiscal-v84.test.mjs',
  'tests/acerto-persistente-v84.test.mjs',
  'tests/parametrizar-v84.test.mjs',
  'tests/precificar-v84.test.mjs',
  'tests/etl-multi-uf-v85.test.mjs',
  'tests/motor-multi-uf-v85.test.mjs',
  'tests/adrc-st-v85.test.mjs',
  'tests/matriz-tributaria-ssot-v851.test.mjs',
  'tests/classificador-golden-set-v851.test.mjs',
  'tests/confirmacao-granular-v851.test.mjs',
  'tests/camada1-xml-creditos-difal-v860.test.mjs',
  'tests/camada2-cpc16-precificacao-split-v860.test.mjs',
  'tests/camada3-depara-entrada-nts2026-v860.test.mjs',
  'tests/adversarial-m1.test.mjs',
  'tests/m1-challenger-stress.test.mjs',
  'tests/m2-challenger-it3-empirical.test.mjs',
  'tests/m2-challenger-it3-verification.test.mjs',
  'tests/camada4-mp1399-persistencia-v860.test.mjs',
  'tests/etapa1-navegacao-hub-apuracao-v870.test.mjs',
  'tests/etapa2-contratos-regras-gabarito-v870.test.mjs',
  'tests/etapa3-nucleo-trivalente-credito-v870.test.mjs',
  'tests/etapa4-perguntas-auditoria-erp-seguranca-v870.test.mjs',
  'tests/etapa5-integracao-ui-fluxos-v870.test.mjs',
  'tests/etapa6-persistencia-diff-kpis-v870.test.mjs',
  'tests/v871-e1-cest-aliquotas-ncm.test.mjs',
  'tests/v871-e2-periodo-simples-cfop-stateleak.test.mjs',
  'tests/v871-e3-custos-precificacao-split.test.mjs',
  'tests/v871-e4-refino-cclasstrib-beneficios-lote.test.mjs',
  'tests/v871-e5-aba06-rfb-homologacao.test.mjs',
  'tests/v880-f1a-anexos-mercadorias.test.mjs',
  'tests/v880-f1b-servicos-nbs-imoveis.test.mjs',
  'tests/v880-f2-multiuf-sp-sc-pr.test.mjs',
  'tests/v880-f3-exportadores-efd-adrcst.test.mjs',
  'tests/v880-f4-fatiamento-ui-release.test.mjs',
  'tests/v880-f4-24-casos-praticos.test.mjs',
  'tests/v881-bateria-53-hipoteses-fiscais.test.mjs',
  'tests/v881-bateria-55-hipoteses-simples.test.mjs',
  'tests/v890-workflow-real-5xmls-2026-2027.test.mjs',
  'tests/v890-w3-roca-gagliauto-custos-html.test.mjs',
  'tests/v891-logica-precificacao-b2b-b2c.test.mjs',
  'tests/v892-p0-p1-fluxo-paridade-ux.test.mjs',
  'tests/v892-p2-persistencia-api-ux.test.mjs',
  'tests/estoque-cbs-normas.test.mjs',
  'tests/estoque-cbs-schema-repo.test.mjs',
  'tests/estoque-cbs-motor-bridge.test.mjs',
  'tests/estoque-cbs-ingestao-api.test.mjs',
  'tests/estoque-cbs-entrega-gestao.test.mjs',
  'tests/estoque-cbs-ui.test.mjs',
  'tests/estoque-cbs-e7a-saneamento-produto.test.mjs',
  'tests/estoque-cbs-adi-rfb-10-2026.test.mjs',
  'tests/estoque-cbs-e7b-conciliacao-sped.test.mjs',
  'tests/estoque-cbs-e7c-sped-merge.test.mjs',
  'tests/estoque-cbs-i1-raspagem-sheets.test.mjs',
  'tests/estoque-cbs-i2-matriz-30-itens.test.mjs',
  'tests/estoque-cbs-i3-varejo-52-itens.test.mjs',
  'tests/v896-estoque-cbs-etapa1-legal-ingestao.test.mjs',
  'tests/etapa1-difal-binome-pr.test.mjs',
  'tests/etapa2-paridade-motores-pr.test.mjs',
  'tests/etapa3-relatorios-metadados-v891.test.mjs',
  'tests/v892-etapa1-arrecadacao-complemento-recuperabilidade.test.mjs',
  'tests/v892-etapa2-demonstrativo-incidencias-erp-saida.test.mjs',
  'tests/v892-etapa3-ui-exportadores-erp-saida.test.mjs',
  'tests/v893-etapa1-custos-regimes-cst60.test.mjs',
  'tests/v893-etapa2-criticas-cfop1403-cest-gasosa.test.mjs',
  'tests/v893-etapa3-criticas-extracao-csp-regimes.test.mjs',
  'tests/paridade-relatorios-coerencia-temporal.test.mjs',
  'tests/ux-redesign-onda-a-design-system.test.mjs',
  'tests/ux-redesign-onda-b-simples-hibrido-estados-vazios.test.mjs',
  'tests/ux-redesign-onda-c-aba01-3camadas.test.mjs',
  'tests/ux-redesign-onda-d-precificar-parametrizar.test.mjs',
  'tests/v894-guia-grpr-assistida-pr.test.mjs',
  'tests/v894-gnre-webservice-a1.test.mjs',
  'tests/v895-cadastro-crud-cert-a1-grpr.test.mjs',
  'tests/docs-automation-ssot.test.mjs',
];

// Suporte a execução de suíte única via CLI: node scripts/test.mjs tests/foo.test.mjs
const cliArgs = process.argv.slice(2).filter((a) => a.endsWith('.mjs'));
const entries = cliArgs.length > 0 ? cliArgs : ALL_TESTS;

// Externos — não empacotar, deixar o Node resolver em runtime
const EXTERNALS = [
  'react', 'react-dom',
  'pdf-parse',
  '@google/genai',
  'next', 'next/server',
  'jsdom',
  'decimal.js',
  'pg',
  'node:*',
];

// ─────────────────────────── RUNNER ───────────────────────────
await ensureParse();
const failedSuites = [];

try {
  // 1) Ordem de hooks nos componentes (typecheck não pega; quebrar isso é tela branca)
  {
    console.log('\n──────── scripts/hookcheck.mjs ────────');
    const r = spawnSync(process.execPath, ['scripts/hookcheck.mjs', 'components'], { stdio: 'inherit' });
    if (r.status !== 0) failedSuites.push('scripts/hookcheck.mjs');
  }

  // 2) Fumaça de UI em DOM real (jsdom) — monta, digita, troca select, desmonta
  {
    console.log('\n──────── scripts/ui-smoke.mjs ────────');
    const r = spawnSync(process.execPath, ['scripts/ui-smoke.mjs'], { stdio: 'inherit' });
    if (r.status !== 0) failedSuites.push('scripts/ui-smoke.mjs');
  }

  // 3) Suítes de testes TypeScript/JS
  for (const entry of entries) {
    // Verifica se o arquivo existe antes de tentar buildar
    if (!existsSync(join(ROOT, entry))) {
      console.warn(`\n⚠  ${entry} não encontrado — pulando`);
      continue;
    }

    const out = '.bundle-' + entry.split('/').pop() + '.mjs';
    try {
      try {
        await build({
          entryPoints: [entry],
          bundle: true,
          platform: 'node',
          format: 'esm',
          target: 'node20',
          outfile: out,
          plugins: [inlineTs, shim],
          logLevel: 'warning',
          external: EXTERNALS,
        });
      } catch (err) {
        console.error(`✗ build de teste falhou em ${entry}: ${err.message ?? err}`);
        failedSuites.push(entry);
        continue;
      }
      console.log(`\n──────── ${entry} ────────`);
      const r = spawnSync(process.execPath, [out], { stdio: 'inherit' });
      if (r.status !== 0) failedSuites.push(entry);
    } finally {
      await rm(out, { force: true });
    }
  }
} finally {
  await rm('.parse-csv.ts', { force: true });
}

if (failedSuites.length > 0) {
  console.error(`\n✗ ${failedSuites.length} suíte(s) falharam:`);
  for (const suite of failedSuites) {
    console.error(`  - ${suite}`);
  }
  process.exit(1);
}
console.log('\nSUÍTES COMPLETAS ✓');
