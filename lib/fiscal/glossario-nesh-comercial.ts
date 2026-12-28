/**
 * Camada Semântica & Regras NESH Comerciais (RGI 1-6 + Notas de Seção/Capítulo).
 *
 * Módulo-folha 100% isomórfico (`DEP-1`): zero imports de `node:*`, `lib/engine.ts`,
 * `components/` ou `app/`. Todas as regras operam sobre normalização morfológica,
 * substantivo-núcleo (*head noun*), qualificadores técnicos e guardas de exclusão.
 */

export interface RegraNeshEstrutural {
  id: string;
  regraLegal: string;
  inclui: RegExp;
  exclui?: RegExp;
  ncmsPreferenciais: readonly string[];
  prefixosExcluidos?: readonly string[];
  sobrescreveMaterial?: boolean;
}

export interface RegraPenalidadeCapitulo {
  id: string;
  prefixo: string;
  penalidade: number;
  desbloqueiaCom: RegExp;
  exigePresencaDe?: RegExp;
}

export interface ResultadoSinaisNesh {
  regrasAplicadas: Array<{
    id: string;
    regraLegal: string;
    ncmsPreferenciais: readonly string[];
  }>;
  ncmsBonus: Map<string, { bonus: number; regraLegal: string }>;
  prefixosExcluidos: Set<string>;
  penalidadesCapitulo: Array<{ prefixo: string; penalidade: number }>;
  sobrescreveMaterial: boolean;
  expansoesVocabulario: string[];
}

const REGEX_DIACRITICOS = /[\u0300-\u036f]/g;
const REGEX_INVALIDOS_NESH = /[^a-z0-9<>+%.\s-]/g;

/**
 * Normaliza texto comercial para confronto semântico sem acentos e sem pontuação ruidosa.
 */
export function normalizarTextoNesh(s: string): string {
  if (!s) return '';
  return s
    .replace(/<[^>]*>/g, ' ')
    .toLowerCase()
    .normalize('NFD')
    .replace(REGEX_DIACRITICOS, '')
    .replace(/[“”‘’]/g, ' ')
    .replace(/superior a/g, '>')
    .replace(/inferior a/g, '<')
    .replace(REGEX_INVALIDOS_NESH, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

/**
 * Adjetivos, modificadores genéricos e unidades de embalagem de baixo poder discriminante.
 * Quando a consulta possui ao menos um substantivo-núcleo fora deste conjunto,
 * estes tokens recebem peso atenuado no ranking lexical, evitando capturas espúrias
 * (ex.: "gasolina comum" casando por "comum" com zíper de metal comum 9607.11.00).
 */
export const ADJETIVOS_MODIFICADORES_GENERICOS: ReadonlySet<string> = new Set([
  'comum',
  'comuns',
  'eletrico',
  'eletrica',
  'eletricos',
  'eletricas',
  'branco',
  'branca',
  'brancos',
  'brancas',
  'preto',
  'preta',
  'amarelo',
  'amarela',
  'marrom',
  'azul',
  'vermelho',
  'vermelha',
  'verde',
  'cinza',
  'seca',
  'seco',
  'integral',
  'tradicional',
  'externa',
  'externo',
  'interna',
  'interno',
  'simples',
  'duplo',
  'dupla',
  'unipolar',
  'monopolar',
  'bipolar',
  'tripolar',
  'adulto',
  'adultos',
  'tipo',
  'uso',
  'sem',
  'com',
  'para',
  'lata',
  'litro',
  'litros',
  'garrafa',
  'pacote',
  'rolo',
  'caixa',
  'unidade',
  'fatiado',
  'fatiada',
  'natural',
  'puro',
  'pura',
  'especial',
  'premium',
  'original',
  'classico',
  'classica',
  'padrao',
  'posto',
  'hidratante',
  'anticaspa',
  'curva',
  'din',
  'flexivel',
  'corrugado',
  'corrugada',
  'soldavel',
  'refinado',
  'refinada',
  'aditivada',
  'aditivado',
  'hibrido',
  'hibrida',
  'slim',
  'turbo',
  'eco',
  'led',
  'cortag',
  'cx',
  'pc',
  'un',
  'completo',
  'completa',
  'completos',
  'completas',
  'parte',
  'partes',
  'conjunto',
  'conjuntos',
  'kit',
  'kits',
  'peca',
  'pecas',
  'acessorio',
  'acessorios',
  'mecanismo',
  'mecanismos',
]);

/**
 * Expansões lexicais entre jargão comercial de NF-e e nomenclatura oficial da NCM/NESH.
 */
export const SINONIMOS_COMERCIAIS_NESH: Readonly<Record<string, readonly string[]>> = {
  shampoo: ['xampu', 'xampus'],
  xampu: ['xampus'],
  disjuntor: ['disjuntores', 'interruptor', 'circuitos'],
  eletroduto: ['tubos', 'polimeros', 'cloreto', 'vinila'],
  conduite: ['tubos', 'polimeros', 'cloreto', 'vinila'],
  mussarela: ['mozarela', 'queijos'],
  muzzarella: ['mozarela', 'queijos'],
  muzzarela: ['mozarela', 'queijos'],
  refrigerante: ['aguas', 'gaseificadas', 'adicionadas', 'acucar', 'edulcorantes'],
  refrig: ['aguas', 'gaseificadas', 'adicionadas', 'acucar', 'aromatizadas', 'refrigerante'],
  gasosa: ['aguas', 'gaseificadas', 'adicionadas', 'acucar', 'aromatizadas', 'refrigerante'],
  guarana: ['aguas', 'gaseificadas', 'adicionadas', 'acucar', 'aromatizadas', 'refrigerante'],
  guar: ['aguas', 'gaseificadas', 'adicionadas', 'acucar', 'aromatizadas', 'refrigerante'],
  tubaina: ['aguas', 'gaseificadas', 'adicionadas', 'acucar', 'aromatizadas', 'refrigerante'],
  soda: ['aguas', 'gaseificadas', 'adicionadas', 'acucar', 'aromatizadas', 'refrigerante'],
  energetico: ['bebidas', 'nao', 'alcoolicas', 'aguas'],
  bateria: ['acumuladores', 'eletricos', 'chumbo', 'arranque'],
  chuveiro: ['aquecedores', 'eletricos', 'agua', 'imersao'],
  ducha: ['aquecedores', 'eletricos', 'agua', 'imersao'],
  camera: ['cameras', 'televisao', 'digitais', 'video'],
  cftv: ['cameras', 'televisao', 'digitais', 'video'],
  fechadura: ['fechaduras', 'ferrolhos'],
  cimento: ['cimentos', 'portland', 'comum'],
  argamassa: ['argamassas', 'concretos', 'refratarios'],
  tinta: ['tintas', 'vernizes', 'polimeros', 'acrilicos'],
  gasolina: ['gasolinas', 'petroleo'],
  lubrificante: ['oleos', 'lubrificantes', 'aditivos'],
  dipirona: ['medicamentos', 'doses', 'retalho'],
  paracetamol: ['medicamentos', 'doses', 'retalho'],
  ibuprofeno: ['medicamentos', 'doses', 'retalho'],
  amoxicilina: ['medicamentos', 'doses', 'retalho'],
  losartana: ['medicamentos', 'doses', 'retalho'],
  omeprazol: ['medicamentos', 'doses', 'retalho'],
  comprimido: ['medicamentos', 'doses', 'retalho'],
  capsula: ['medicamentos', 'doses', 'retalho'],
  racao: ['alimentos', 'caes', 'gatos', 'retalho'],
  cachorro: ['alimentos', 'caes', 'gatos', 'retalho'],
  tomada: ['tomadas', 'polarizada', 'plugues'],
  lampada: ['lampadas', 'tubos', 'diodos', 'emissores', 'luz', 'led'],
  pilsen: ['cervejas', 'malte'],
  lager: ['cervejas', 'malte'],
  chopp: ['cervejas', 'malte'],
  chope: ['cervejas', 'malte'],
  bavaria: ['cervejas', 'malte'],
  skol: ['cervejas', 'malte'],
  brahma: ['cervejas', 'malte'],
  heineken: ['cervejas', 'malte'],
  antarctica: ['cervejas', 'malte'],
  amstel: ['cervejas', 'malte'],
  bombom: ['wafers', 'waffles', 'chocolate', 'cacau'],
  sonho: ['wafers', 'waffles', 'chocolate', 'cacau'],
  valsa: ['wafers', 'waffles', 'chocolate', 'cacau'],
  ouro: ['wafers', 'waffles', 'chocolate', 'cacau'],
  acai: ['frutas', 'congeladas', 'preparacoes', 'alimenticias'],
  cachaca: ['aguardentes', 'cana', 'acucar', 'rum'],
  aguardente: ['aguardentes', 'cana', 'acucar', 'rum'],
  pinga: ['aguardentes', 'cana', 'acucar', 'rum'],
  tang: ['preparacoes', 'bebidas', 'alimenticias'],
  clight: ['preparacoes', 'bebidas', 'alimenticias'],
  mid: ['preparacoes', 'bebidas', 'alimenticias'],
  cuca: ['padaria', 'pastelaria', 'bolos'],
  cuke: ['padaria', 'pastelaria', 'bolos'],
  polvilho: ['biscoitos', 'bolachas', 'padaria'],
  pneu: ['pneumaticos', 'novos', 'borracha', 'automoveis'],
  res: ['resistencia', 'resistencias', 'aquecimento', 'eletrica'],
  resis: ['resistencia', 'resistencias', 'aquecimento', 'eletrica'],
  resist: ['resistencia', 'resistencias', 'aquecimento', 'eletrica'],
  res3t: ['resistencia', 'resistencias', 'aquecimento', 'eletrica'],
  res4t: ['resistencia', 'resistencias', 'aquecimento', 'eletrica'],
  aquec: ['aquecedor', 'aquecedores', 'agua', 'eletrico'],
  chu: ['chuveiro', 'ducha', 'aquecedor', 'agua', 'eletrico'],
  du: ['ducha', 'chuveiro', 'aquecedor', 'agua', 'eletrico'],
  shower: ['ducha', 'chuveiro', 'aquecedor', 'agua', 'eletrico'],
  desviador: ['chuveiro', 'ducha', 'aquecedor', 'parte', 'eletrico'],
};

/**
 * Capítulos e códigos armadilha penalizados quando a descrição não traz contexto explícito
 * (brinquedos Cap. 95, fechos/zíperes/escovas Cap. 96, antiguidades Cap. 97, sucata 8549,
 * tubos de hemodiálise 3917.32.21/51 e pneus recauchutados 4012).
 */
export const CAPITULOS_PENALIZADOS_SEM_CONTEXTO: readonly RegraPenalidadeCapitulo[] = [
  {
    id: 'pen_cap95_brinquedo',
    prefixo: '95',
    penalidade: 52,
    desbloqueiaCom:
      /\b(brinqued\w*|bonec\w*|jog[oa]s?|quebra\s*cabeca|videogame|console|patin\w*|bola\s+de|raquete\w*|pesca|carnaval|fantasia|natal|infantil|crianca\w*|lazer|esport\w*|pelucia|lego|baralho|xadrez|trenzinho)\b/i,
  },
  {
    id: 'pen_cap96_diversos',
    prefixo: '96',
    penalidade: 45,
    desbloqueiaCom:
      /\b(ziper\w*|fecho\s+ecler|bot(?:ao|oes)|escova\w*|vassoura\w*|rodo\w*|pincel|pinceis|caneta\w*|lapis|lapiseira\w*|giz|carimbo\w*|isqueiro\w*|cachimbo\w*|pente\w*|presilha\w*|absorvente\w*|fralda\w*|termica\w*|manequim|tripe\w*)\b/i,
  },
  {
    id: 'pen_cap97_arte',
    prefixo: '97',
    penalidade: 50,
    desbloqueiaCom:
      /\b(quadro\w*|pintura\s+a\s+oleo|escultura\w*|antiguidade\w*|colecao|colecionador\w*|numismatica|filatelia|selo\s+postal|obra\s+de\s+arte)\b/i,
  },
  {
    id: 'pen_8549_sucata',
    prefixo: '8549',
    penalidade: 60,
    desbloqueiaCom:
      /\b(sucata\w*|residuo\w*|desperdicio\w*|descarte\w*|lixo\s+eletronico|inservivel|reciclagem|reciclavel)\b/i,
  },
  {
    id: 'pen_3917_hemodialise_21',
    prefixo: '39173221',
    penalidade: 65,
    desbloqueiaCom: /\b(hemodialise|dialise|oxigenacao\s+sanguinea|capilar\s+medico)\b/i,
  },
  {
    id: 'pen_3917_hemodialise_51',
    prefixo: '39173251',
    penalidade: 65,
    desbloqueiaCom: /\b(hemodialise|dialise|oxigenacao\s+sanguinea|capilar\s+medico)\b/i,
  },
  {
    id: 'pen_4012_recauchutado',
    prefixo: '4012',
    penalidade: 48,
    exigePresencaDe: /\bpneus?\b/i,
    desbloqueiaCom: /\b(recauchut\w*|remold\w*|usad[oa]s?|recapad\w*|recicl\w*)\b/i,
  },
];

/**
 * Regras estruturais NESH de desambiguação (substantivo-núcleo + qualificadores + exclusões).
 * Cada NCM preferencial indicado é validado em runtime contra `ds.byD8` em `lib/engine.ts`.
 */
export const REGRAS_NESH_ESTRUTURAIS: readonly RegraNeshEstrutural[] = [
  // ───────── ELÉTRICA & CONDUTORES (Nota 1-f Seção XV) ─────────
  {
    id: 'nesh_condutor_eletrico_conector',
    regraLegal: 'RGI 1 + NESH 8544.42 (Condutor elétrico munido de peça de conexão)',
    inclui:
      /\b((?:fio|fios|cabo|cabos)\s+(?:de\s+)?(?:cobre|eletric[oa]s?|flexive(?:l|is)|pp)|condutor\w*\s+eletric\w*|cabo\s+de\s+forca)\b.*\b(conector\w*|plugue\w*|plug\w*|tomada\w*|extensao|macho|femea)\b/i,
    exclui: /\b(coaxial|fibra\s+optica|rede|utp|cat[567]|hdmi|usb|vassoura|panela|enxada|dental|sutura)\b/i,
    ncmsPreferenciais: ['85444200', '85444900'],
    prefixosExcluidos: ['7403', '7419', '854420'],
    sobrescreveMaterial: true,
  },
  {
    id: 'nesh_condutor_eletrico_nu',
    regraLegal: 'RGI 1 + Cap. 74 NESH 7408.11 (Fio de cobre nu, sem isolamento)',
    inclui: /\b(fio|fios|cabo|cabos)\s+(?:de\s+)?cobre\b.*\b(nu|nus|sem\s+isolamento)\b/i,
    exclui: /\b(isolad[oa]s?|flexive(?:l|is)|pp|pvc|750v|1kv)\b/i,
    ncmsPreferenciais: ['74081100', '74081900'],
    prefixosExcluidos: ['7403', '7419'],
  },
  {
    id: 'nesh_condutor_eletrico_isolado',
    regraLegal: 'Nota 1-f Seção XV + RGI 1 NESH 8544.49 (Condutores elétricos isolados)',
    inclui:
      /\b((?:fio|fios|cabo|cabos)\s+(?:de\s+)?cobre|(?:cabo|cabos)\s+(?:eletric[oa]s?|flexive(?:l|is)|pp|rigido|paralelo)|(?:fio|fios)\s+(?:eletric[oa]s?|flexive(?:l|is)|paralelo|rigido)|condutor\w*\s+eletric\w*)\b/i,
    exclui:
      /\b(coaxial|fibra\s+optica|rede|utp|cat[567]|hdmi|usb|vassoura|panela|enxada|aco|dental|sutura|algodao|poliester|seda|nu|nus|sem\s+isolamento|wire-bar|conector\w*|plugue\w*|extensao)\b/i,
    ncmsPreferenciais: ['85444900', '85444200'],
    prefixosExcluidos: ['7403', '7419', '7408', '854420'],
    sobrescreveMaterial: true,
  },
  {
    id: 'nesh_eletroduto_conduite_pvc',
    regraLegal: 'RGI 1 + NESH 3917 (Eletrodutos e conduítes plásticos de PVC/PE)',
    inclui: /\b(eletrodutos?|conduites?)\b/i,
    exclui: /\b(aco|ferro|galvanizad[oa]s?|aluminio|metalic[oa]s?|zincad[oa]s?)\b/i,
    ncmsPreferenciais: ['39172300', '39173229', '39173900'],
    prefixosExcluidos: ['39173221', '39173251'],
  },
  {
    id: 'nesh_disjuntor',
    regraLegal: 'RGI 1 + NESH 8536.20 (Disjuntores para tensão <= 1.000 V)',
    inclui: /\bdisjuntor(?:es)?\b/i,
    exclui: /\b(alta\s+tensao|media\s+tensao|>\s*1000\s*v|13[.,]?8\s*kv|15\s*kv)\b/i,
    ncmsPreferenciais: ['85362000'],
    prefixosExcluidos: ['8535'],
  },
  {
    id: 'nesh_tomada_eletrica',
    regraLegal: 'RGI 1 + NESH 8536.69 (Tomadas de corrente para tensão <= 1.000 V)',
    inclui: /\btomadas?\b/i,
    exclui: /\b(ar\s+comprimido|forca\s+trator|pto|hidraulic[oa]|video|foto|tempo)\b/i,
    ncmsPreferenciais: ['85366910', '85366990'],
    prefixosExcluidos: ['853690'],
  },
  {
    id: 'nesh_lampada_led',
    regraLegal: 'RGI 1 + NESH 8539.52 (Lâmpadas e tubos de diodos emissores de luz LED)',
    inclui: /\b(lampadas?\b.*\bled\b|\bled\b.*\blampadas?|\b(?:bulbo|tubular)\s+led)\b/i,
    exclui: /\b(lanterna|farol|luminaria|refletor|pisca|natal|fita\s+led)\b/i,
    ncmsPreferenciais: ['85395200', '85395100'],
  },
  {
    id: 'nesh_chuveiro_eletrico',
    regraLegal: 'RGI 1 + NESH 8516.10 (Aquecedores elétricos de água / chuveiros elétricos)',
    inclui:
      /\b(?:(?:chuveiros?|duchas?|aquec(?:edor(?:es)?)?|chu|du|shower)\b.*\b(eletric\w*|eletronic\w*|multitemperatura\w*|blindad\w*|127v|220v|\d{3,4}\s*w|agua|banho|jet|comfort|futura|star|storm|advanced|acqua|loren|bella|versatil|bonificad\w*)|maxi\s*banho|loren\s*comfort|acq(?:ua)?\s*(?:star|storm)|duo\s*shower|top\s*jet)\b/i,
    exclui: /\b(higienic\w*|fria|registro|torneira\s+parede|box|cortina|ralo|mangueira|suporte|resistencia\w*|resist\b|resis\b|res\b|res3t\b|res4t\b|desviador(?:es)?)\b/i,
    ncmsPreferenciais: ['85161000'],
    prefixosExcluidos: ['3922', '8481', '7324'],
    sobrescreveMaterial: true,
  },
  {
    id: 'nesh_resistencia_aquecimento_8516',
    regraLegal: 'RGI 1 + RGI 6 NESH 8516.80 (Resistências elétricas de aquecimento)',
    inclui: /\b(?:resis|resist|res3t|res4t|resistencias?|res\s+(?:loren\w*|fama|hydra|corona|sintex|cardal|zagonel|tramontina|127v|220v|\d{3,4}\s*w|elet\w*|ducha|chuveiro|bonificad\w*))\b/i,
    exclui: /\b(eletronica|smd|ohm|resistor|mecanica|tracao|resina|reservatorio|residencial|epoxi|tinta)\b/i,
    ncmsPreferenciais: ['85168010', '85168090', '85168000'],
    sobrescreveMaterial: true,
  },
  {
    id: 'nesh_desviador_parte_8516',
    regraLegal: 'RGI 1 + RGI 6 NESH 8516.90 (Partes e acessórios de aparelhos eletrotérmicos / desviador)',
    inclui: /\bdesviador(?:es)?\b/i,
    exclui: /\b(fluxo\s+ferroviario|trilho|trem|ar\s+condicionado\s+automotivo)\b/i,
    ncmsPreferenciais: ['85169000'],
    sobrescreveMaterial: true,
  },
  {
    id: 'nesh_camera_seguranca_ip',
    regraLegal: 'RGI 1 + NESH 8525.89 (Câmeras de vídeo/segurança, CFTV e IP)',
    inclui:
      /\b(cameras?\b.*\b(seguranca|vigilancia|monitoramento|ip|wifi|wi-fi|cftv|dome|bullet|infrared|infravermelho)|cftv\b.*\bcameras?|\bcftv\b)\b/i,
    exclui: /\b(lente\w*|objetiva\w*|suporte\w*|cabo\w*|fonte\w*|tripe\w*|fria|frigorific\w*)\b/i,
    ncmsPreferenciais: ['85258929', '85258919', '85258913'],
    prefixosExcluidos: ['9002', '9006'],
  },

  // ───────── CONSTRUÇÃO & HIDRÁULICA ─────────
  {
    id: 'nesh_fechadura_porta',
    regraLegal: 'RGI 1 + NESH 8301.40 (Outras fechaduras e ferrolhos de metais comuns)',
    inclui: /\bfechaduras?\b/i,
    exclui: /\b(automot\w*|veicul\w*|carro\w*|move(?:l|is)|cofre\w*|cadeado\w*|eletronic\w*|digital|biometric\w*)\b/i,
    ncmsPreferenciais: ['83014000', '83013000'],
    prefixosExcluidos: ['830150', '830110', '830120'],
  },
  {
    id: 'nesh_cimento_portland',
    regraLegal: 'RGI 1 + NESH 2523.29 (Cimentos Portland comuns / CP)',
    inclui: /\bcimentos?\b.*\b(cp|portland|comum|cinza|estrutural|obras|50\s*kg|25\s*kg|cp[\s-]*ii|cp[\s-]*iii|cp[\s-]*iv|cp[\s-]*v)\b/i,
    exclui: /\b(cola|argamassa|aditivo|impermeabilizante|odontolog\w*|cirurgic\w*|branco|aluminoso|refratario|asfalto|betoneira)\b/i,
    ncmsPreferenciais: ['25232910', '25232990'],
    prefixosExcluidos: ['3824', '3214'],
  },
  {
    id: 'nesh_argamassa',
    regraLegal: 'RGI 1 + NESH 3824.50 (Argamassas e concretos não refratários)',
    inclui: /\bargamassas?\b/i,
    exclui: /\brefratari\w*\b/i,
    ncmsPreferenciais: ['38245000'],
  },
  {
    id: 'nesh_tinta_acrilica',
    regraLegal: 'RGI 1 + NESH 3209.10 (Tintas à base de polímeros acrílicos em meio aquoso)',
    inclui: /\btintas?\b.*\b(acrilic\w*|latex|pva|emulsao|parede|imobiliaria|fosca|semibrilho|acetinada)\b/i,
    exclui:
      /\b(impressora|cartucho|toner|caneta|tatuagem|cabelo|capilar|artistica|ceramica|vidro|automotiva|pu|epoxi|pincel|rolo\s+para)\b/i,
    ncmsPreferenciais: ['32091010', '32099011'],
    prefixosExcluidos: ['3207', '3215', '3208'],
    sobrescreveMaterial: true,
  },
  {
    id: 'nesh_tubo_pvc',
    regraLegal: 'RGI 1 + NESH 3917.23 (Tubos rígidos de polímeros de cloreto de vinila PVC)',
    inclui:
      /\b(tubos?|canos?)\b.*\b(pvc|esgoto|agua\s+fria|soldave(?:l|is)|roscave(?:l|is)|irrigacao|cloreto\s+de\s+vinila)\b/i,
    exclui: /\b(hemodialise|dialise|ensaio|vidro|aco|cobre|ferro|aluminio|cola|anel)\b/i,
    ncmsPreferenciais: ['39172300', '39173900'],
    prefixosExcluidos: ['39173221', '39173251'],
  },

  // ───────── BEBIDAS & ALIMENTAÇÃO ─────────
  {
    id: 'nesh_cerveja_sem_alcool',
    regraLegal: 'RGI 1 + NESH 2202.91 (Cerveja sem álcool)',
    inclui: /\bcervejas?\b.*\b(sem\s+alcool|zero(?:\s+alcool)?|0[.,\s]0|nao\s+alcoolic\w*)\b/i,
    exclui: /\b(copo|taca|caneca|chopeira|abridor|cosmetic\w*|shampoo|xampu)\b/i,
    ncmsPreferenciais: ['22029100'],
    prefixosExcluidos: ['2203', '90'],
  },
  {
    id: 'nesh_cerveja_malte',
    regraLegal: 'RGI 1 + NESH 2203.00 (Cervejas de malte)',
    inclui:
      /\b(cervejas?|chop+p?|chope|bavaria|pilsen|lager|heineken|skol|brahma|antarctica|amstel)\b/i,
    exclui: /\b(sem\s+alcool|zero(?:\s+alcool)?|0[.,\s]0|nao\s+alcoolic\w*|copo|taca|caneca|chopeira|abridor|extrator)\b/i,
    ncmsPreferenciais: ['22030000'],
    prefixosExcluidos: ['2202'],
  },
  {
    id: 'nesh_cachaca_aguardente',
    regraLegal: 'RGI 1 + RGI 6 NESH 2208.40.00 (Cachaça e aguardente de cana-de-açúcar)',
    inclui:
      /\b(cachacas?|aguardentes?(?:\s+de\s+cana)?|pingas?|caninhas?|velho\s+barreiro|ypioca|pitu)\b/i,
    exclui: /\b(vinho|uva|vinica|grappa|bagaceira|etanol\s+combustivel|alcool\s+combustivel)\b/i,
    ncmsPreferenciais: ['22084000'],
    prefixosExcluidos: ['220720', '220710'],
  },
  {
    id: 'nesh_bombom_wafer',
    regraLegal: 'RGI 1 + RGI 6 NESH 1905.32.00 (Bombons com casquinha wafer / waffles recheados)',
    inclui:
      /\b(sonho\s+de\s+valsa|ouro\s+branco|serenata\s+de\s+amor|bombom\w*\s+.*wafer|wafer\s+.*bombom)\b/i,
    exclui: /\b(caixa\s+vazia|papel\s+embrulho|display\s+vazio)\b/i,
    ncmsPreferenciais: ['19053200', '18069000'],
  },
  {
    id: 'nesh_acai_creme_preparacao',
    regraLegal: 'RGI 1 + SC Cosit nº 98.264 — NESH 2106.90.90 (Creme/preparação de açaí com guaraná/açúcar)',
    inclui:
      /\bacai\b.*\b(creme|guarana|xarope|acucar|sorvete|tigela|pote|mix|leite|banana|morango)\b/i,
    exclui: /\b(geleia|doce|compota|marmelade|cozid[oa])\b/i,
    ncmsPreferenciais: ['21069090', '08119000'],
    prefixosExcluidos: ['2007'],
  },
  {
    id: 'nesh_acai_polpa',
    regraLegal: 'RGI 1 + SC Cosit nº 98.295 — NESH 0811.90.00 (Polpa/fruta de açaí congelada)',
    inclui: /\bacai\b/i,
    exclui: /\b(geleia|doce|compota|marmelade|cozid[oa]|creme|guarana|xarope|acucar|sorvete)\b/i,
    ncmsPreferenciais: ['08119000', '21069090'],
    prefixosExcluidos: ['2007'],
  },
  {
    id: 'nesh_po_refresco_tang',
    regraLegal: 'RGI 1 + RGI 6 NESH 2106.90.29 / 2106.90.90 (Pó para refresco / preparado sólido para bebidas)',
    inclui:
      /\b(tang|clight|mid|ki[\s-]*suco|frisco|camp|po\s+para\s+refresco|refresco\s+em\s+po|suco\s+em\s+po|preparado\s+solido\s+para\s+refresco)\b/i,
    exclui: /\b(jarra|copo|mixer)\b/i,
    ncmsPreferenciais: ['21069029', '21069090'],
    prefixosExcluidos: ['21069010', '2009'],
  },
  {
    id: 'nesh_biscoito_polvilho',
    regraLegal: 'RGI 1 + NESH 1905.90.90 (Biscoitos de polvilho — CEST 17.031.02)',
    inclui: /\b(biscoit\w*\s+(?:de\s+)?polvilho|polvilho\s+assado)\b/i,
    exclui: /\b(farinha\s+de\s+polvilho|polvilho\s+azedo\s+1kg|polvilho\s+doce\s+1kg|amido)\b/i,
    ncmsPreferenciais: ['19059090'],
    prefixosExcluidos: ['190110', '190531'],
  },
  {
    id: 'nesh_bolacha_biscoito_doce',
    regraLegal: 'RGI 1 + RGI 6 NESH 1905.31.00 / 1905.90.20 (Bolachas e biscoitos)',
    inclui: /\b(bolachas?|biscoitos?)\b/i,
    exclui:
      /\b(polvilho|salgadinho|agua\s+e\s+sal|cream\s+cracker|wafer|cachorro|cao|caes|pet|pacote\s+vazio)\b/i,
    ncmsPreferenciais: ['19053100', '19059020', '19059090'],
    prefixosExcluidos: ['190110'],
  },
  {
    id: 'nesh_bolo_cuca',
    regraLegal: 'RGI 1 + RGI 6 NESH 1905.90.90 / 1905.20.90 (Bolos, cucas e produtos de confeitaria)',
    inclui: /\b(bolos?|cucas?|cukes?|rocambole|panetone|muffin|brownie)\b/i,
    exclui: /\b(forma\s+de|assadeira|mistura\s+para|po\s+para|espuma|batedeira)\b/i,
    ncmsPreferenciais: ['19059090', '19052090'],
    prefixosExcluidos: ['190110', '19059010'],
  },
  {
    id: 'nesh_bomba_manual_pera_borracha',
    regraLegal: 'RGI 1 + RGI 6 NESH 4016.99.90 / 8413.20.00 (Bomba manual de borracha não alveolar / pera de transferência)',
    inclui:
      /\b(bomba\s+manual\b.*\b(pera|borracha|diesel|combustivel)|pera\s+(?:de\s+)?borracha\b.*\b(diesel|combustivel|bomba|transferencia)|bulbo\s+(?:de\s+)?borracha\b.*\b(diesel|combustivel))\b/i,
    exclui: /\b(injetora|combustivel\s+eletrica\s+automotiva\s+alta\s+pressao)\b/i,
    ncmsPreferenciais: ['40169990', '84132000'],
    prefixosExcluidos: ['401610'],
    sobrescreveMaterial: true,
  },
  {
    id: 'nesh_refrigerante',
    regraLegal: 'RGI 1 + NESH 2202.10 (Águas gaseificadas adicionadas de açúcar / refrigerantes e gasosas)',
    inclui: /\b(refrigerantes?|refrig\b|gasosas?|tubainas?|sodas?|guarana\b|guar\b)\b/i,
    exclui:
      /\b(gas\s+refrig\w*|fluido\s+refrig\w*|compressor\w*|oleo\s+refrig\w*|maquina|aparelho|balcao|geladeira|xarope|concentrado|soda\s+caustica|soda\s+99|soda\s+perolada|soda\s+escamas|bicarbonato|carbonato|hidroxido|acai|creme|bala\s+de|energetic\w*|suplemento|capsula|em\s+po|cromatograf\w*|fase\s+gasosa|laboratorio|analisador|espectrometr\w*)\b/i,
    ncmsPreferenciais: ['22021000'],
    prefixosExcluidos: ['8418', '8419', '90'],
  },
  {
    id: 'nesh_agua_mineral',
    regraLegal: 'RGI 1 + NESH 2201.10 (Águas minerais e águas gaseificadas não açucaradas)',
    inclui: /\b(aguas?\b.*\b(mineral|minerais|gaseificada\w*|com\s+gas|sem\s+gas|de\s+mesa|potavel))\b/i,
    exclui:
      /\b(sanitaria|oxigenada|destilada|desmineralizada|coco|tonica|saborizada|aromatizada|colonia|perfume|bebedouro|purificador|bomba|caixa|aquecedor|gerador|torneira|termostatica)\b/i,
    ncmsPreferenciais: ['22011000', '22019000'],
    prefixosExcluidos: ['8405', '8421', '2202'],
  },
  {
    id: 'nesh_energetico',
    regraLegal: 'RGI 1 + NESH 2202.99 (Outras bebidas não alcoólicas / energéticos)',
    inclui: /\b(energeticos?|bebidas?\s+energeticas?|energy\s+drink)\b/i,
    exclui: /\b(eficiencia|consumo|painel|solar|medidor|barra\b|gel\b|suplemento\s+em\s+po)\b/i,
    ncmsPreferenciais: ['22029900', '22021000'],
    prefixosExcluidos: ['9022', '8504'],
  },
  {
    id: 'nesh_pao_frances',
    regraLegal: 'RGI 1 + RGI 6 NESH 1905.90.90 (Pão francês / pão de sal comum)',
    inclui:
      /\b(pao|paes)\b.*\b(frances(?:es)?|de\s+sal|cacetinho|careca|comum|caseiro|de\s+agua|italiano|bisnaga|baguete)\b/i,
    exclui: /\b(de\s+forma|queijo|alho|mel|especiarias|assadeira|fatiador|sacola)\b/i,
    ncmsPreferenciais: ['19059090'],
    prefixosExcluidos: ['19059010', '190520'],
  },
  {
    id: 'nesh_pao_de_forma',
    regraLegal: 'RGI 1 + RGI 6 NESH 1905.90.10 (Pão de forma)',
    inclui: /\b(pao|paes)\s+de\s+forma\b/i,
    exclui: /\b(assadeira|forma\s+para|saco|embalagem)\b/i,
    ncmsPreferenciais: ['19059010'],
    prefixosExcluidos: ['19059090'],
  },
  {
    id: 'nesh_ave_preparada_termica',
    regraLegal: 'RGI 1 + Nota Cap. 16 NESH 1602.32 (Aves preparadas/cozidas/assadas)',
    inclui:
      /\b(?:(frang[oa]s?|galinh[ae]s?|peru[s]?|chester|sobrecox[ae]s?|cox[ae]s?\s+de\s+frango|peit[oa]s?\s+de\s+frango)\b.*\b(assad[oa]s?|cozid[oa]s?|grelhad[oa]s?|frit[oa]s?|empanad[oa]s?|defumad[oa]s?|desfiad[oa]s?|rotisseri[ae]?)|(assad[oa]s?|cozid[oa]s?|grelhad[oa]s?|frit[oa]s?|empanad[oa]s?|defumad[oa]s?|desfiad[oa]s?)\b.*\b(frang[oa]s?|galinh[ae]s?|peru[s]?|chester|sobrecox[ae]s?|cox[ae]s?\s+de\s+frango|peit[oa]s?\s+de\s+frango))\b/i,
    exclui: /\b(assadeira|tempero|caldo|sopa)\b/i,
    ncmsPreferenciais: ['16023220', '16023230', '16023290'],
    prefixosExcluidos: ['0207'],
  },
  {
    id: 'nesh_peito_frango_congelado',
    regraLegal: 'RGI 1 + RGI 6 NESH 0207.14.22 (Peitos desossados congelados de aves)',
    inclui: /\bpeitos?\s+(?:de\s+)?(?:frango|galinha|ave)\b/i,
    exclui:
      /\b(assad[oa]s?|cozid[oa]s?|grelhad[oa]s?|frit[oa]s?|empanad[oa]s?|defumad[oa]s?|desfiad[oa]s?|peru|resfriad[oa]s?|fresc[oa]s?)\b/i,
    ncmsPreferenciais: ['02071422', '02071411'],
    prefixosExcluidos: ['1602'],
  },
  {
    id: 'nesh_queijo_mussarela',
    regraLegal: 'RGI 1 + RGI 6 NESH 0406.10.10 (Queijo fresco não maturado — Mozarela)',
    inclui: /\b(mussarela|mozarela|mozzarella|muzzarela)\b/i,
    exclui: /\b(pao\s+de|pizza|lasanha|salgado|esfiha|pastel|sanduiche|ralador|fatiador)\b/i,
    ncmsPreferenciais: ['04061010'],
    prefixosExcluidos: ['040640', '040620', '040630'],
  },
  {
    id: 'nesh_leite_uht',
    regraLegal: 'RGI 1 + RGI 6 NESH 0401.20.10 (Leite UHT não concentrado)',
    inclui: /\bleite\b.*\b(uht|longa\s+vida|caixinha|integral\s+1\s*l|desnatado\s+1\s*l|semidesnatado\s+1\s*l|tp\s+1\s*l)\b/i,
    exclui: /\b(em\s+po|condensado|coco|soja|amendoa|aveia|fermentado|achocolatado|doce\s+de|creme\s+de)\b/i,
    ncmsPreferenciais: ['04012010', '04011010'],
    prefixosExcluidos: ['0402'],
  },
  {
    id: 'nesh_arroz_branco',
    regraLegal: 'RGI 1 + RGI 6 NESH 1006.30.21 (Arroz semibranqueado ou branqueado, polido)',
    inclui: /\barroz\b/i,
    exclui:
      /\b(farinha|floco|biscoito|bolacha|oleo|vinagre|bebida|leite|macarrao|doce|integral|parboilizado|casca|semente|panela|cozedor)\b/i,
    ncmsPreferenciais: ['10063021', '10063011'],
    prefixosExcluidos: ['1104', '1102', '100610', '100620'],
  },
  {
    id: 'nesh_oleo_soja_refinado',
    regraLegal: 'RGI 1 + RGI 6 NESH 1507.90.11 (Óleo de soja refinado em recipientes <= 5 l)',
    inclui: /\boleos?\s+(?:de\s+)?soja\b/i,
    exclui: /\b(bruto|em\s+bruto|hidrogenado|gordura|margarina|tinta|biodiesel|lubrificante)\b/i,
    ncmsPreferenciais: ['15079011', '15079019'],
    prefixosExcluidos: ['1516', '150710'],
  },

  // ───────── COMBUSTÍVEIS, AUTOMOTIVO, FARMÁCIA, HIGIENE & PET ─────────
  {
    id: 'nesh_gasolina',
    regraLegal: 'RGI 1 + RGI 6 NESH 2710.12.59 (Gasolinas de petróleo)',
    inclui: /\bgasolinas?\b/i,
    exclui:
      /\b(aviacao|bomba|filtro|mangueira|tanque|bico|gerador|motor|motosserra|rocadeira|cortador|aditivo\s+para)\b/i,
    ncmsPreferenciais: ['27101259', '27101251'],
    prefixosExcluidos: ['9607', '8413', '8421'],
  },
  {
    id: 'nesh_oleo_lubrificante',
    regraLegal: 'RGI 1 + RGI 6 NESH 2710.19.32 (Óleos lubrificantes com aditivos)',
    inclui:
      /\b(oleos?\s+lubrificantes?|lubrificantes?\b.*\b(motor|automotiv\w*|transmissao|cambio|hidraulic\w*|diesel|flex|sintetic\w*|semissintetic\w*|mineral|\d{1,2}w\d{2})|\d{1,2}w\d{2}\b)\b/i,
    exclui: /\b(intimo|filtro|bomba|trocador|graxa|desengripante|usado|contaminado|comestivel|soja|oliva|coco)\b/i,
    ncmsPreferenciais: ['27101932', '27101931'],
    prefixosExcluidos: ['1516', '1507', '1515', '1509'],
  },
  {
    id: 'nesh_bateria_automotiva',
    regraLegal: 'RGI 1 + NESH 8507.10 (Acumuladores de chumbo para arranque de motores)',
    inclui:
      /\bbaterias?\b.*\b(automotiv\w*|veicular\w*|carro\w*|caminh(?:ao|oes)|moto\w*|estacionaria\w*|chumbo|partida|moura|heliar|zetta|\d{2,3}\s*ah|\b12\s*v\b)\b/i,
    exclui:
      /\b(sucata|usada|inservivel|carregador|cabo|suporte|terminal|musical|instrumento|cozinha|panelas|litio|celular|notebook)\b/i,
    ncmsPreferenciais: ['85071090', '85071010'],
    prefixosExcluidos: ['8549', '9206', '8506'],
  },
  {
    id: 'nesh_acumulador_eletrico',
    regraLegal: 'RGI 1 + NESH 8507.80 (Outros acumuladores elétricos)',
    inclui: /\bacumulador(?:es)?\s+eletric[oa]s?\b/i,
    exclui: /\b(chumbo|automotiv\w*|arranque|partida|litio|niquel|sucata|brinquedo|hidraulico)\b/i,
    ncmsPreferenciais: ['85078000', '85071090', '85076000'],
    prefixosExcluidos: ['9503', '8549'],
  },
  {
    id: 'nesh_pneu_passeio',
    regraLegal: 'RGI 1 + RGI 6 NESH 4011.10 (Pneumáticos novos de automóveis de passageiros)',
    inclui:
      /\bpneus?\b.*\b(passeio|automove(?:l|is)|carro\w*|aro\s*1[3-9]|aro\s*2[0-2]|radial\s+para\s+automovel|\d{3}\s*[\/x ]\s*\d{2}\s*r\s*\d{2})\b/i,
    exclui:
      /\b(recauchut\w*|remold\w*|usad[oa]s?|sucata|camara|bico|valvula|calibrador|caminh(?:ao|oes)|onibus|moto\b|motocicleta|bicicleta|trator|agricola|aviao|aeronave)\b/i,
    ncmsPreferenciais: ['40111000'],
    prefixosExcluidos: ['4012', '4013', '401120', '401140'],
  },
  {
    id: 'nesh_shampoo_xampu',
    regraLegal: 'RGI 1 + NESH 3305.10 (Xampus — preparações capilares)',
    inclui: /\b(shampoos?|xampus?)\b/i,
    exclui: /\b(automotivo|carro|estofado|carpete|tapete|cachorro|caes|gato|pet|veterinari[oa])\b/i,
    ncmsPreferenciais: ['33051000'],
    prefixosExcluidos: ['8516', '3402'],
  },
  {
    id: 'nesh_medicamento_dosado',
    regraLegal: 'RGI 1 + Nota 2 Cap. 30 NESH 3004.90 (Medicamentos preparados para fins terapêuticos em doses)',
    inclui:
      /\b(?:(dipirona|paracetamol|ibuprofeno|amoxicilina|losartana|omeprazol|metformina|sinvastatina|atenolol|captopril|diclofenaco|nimesulida|azitromicina|cetoprofeno)\b.*\b(comprimid\w*|capsula\w*|gotas|xarope|suspensao|solucao\s+oral|ampola\w*|injetave(?:l|is)|blister|caixa|\d+\s*(?:mg|ml|mcg)|medicamento\w*)|medicamentos?\b.*\b(comprimid\w*|capsula\w*|dose\w*|gotas))\b/i,
    exclui: /\b(materia-prima|insumo|ifa|granel|puro\s+quimico|reagente|veterinari[oa])\b/i,
    ncmsPreferenciais: ['30049099', '30049069'],
    prefixosExcluidos: ['2933', '2924', '2918', '2941'],
  },
  {
    id: 'nesh_racao_caes_gatos',
    regraLegal: 'RGI 1 + NESH 2309.10 (Alimentos para cães ou gatos, para venda a retalho)',
    inclui:
      /\b(?:(rac(?:ao|oes))\b.*\b(caes|cao|cachorro\w*|gatos?|felin[oa]s?|canin[oa]s?|pet|filhote\w*|adulto\w*)|alimentos?\s+para\s+(caes|gatos|cachorros?))\b/i,
    exclui: /\b(bovino|suino|aves|peixe|equino|cavalo|comedouro|pote|porta)\b/i,
    ncmsPreferenciais: ['23091000'],
    prefixosExcluidos: ['230990'],
  },
];

const BONUS_POR_POSICAO = [150, 105, 75] as const;

/**
 * Avalia sinais semânticos NESH comerciais sobre o texto normalizado da mercadoria.
 * Retorna bônus ordenados para NCMs preferenciais, exclusões normativas,
 * penalidades contextuais de capítulos-armadilha e expansões de vocabulário.
 */
export function avaliarSinaisNeshComerciais(textoNormalizado: string): ResultadoSinaisNesh {
  const texto = normalizarTextoNesh(textoNormalizado);
  const regrasAplicadas: ResultadoSinaisNesh['regrasAplicadas'] = [];
  const ncmsBonus = new Map<string, { bonus: number; regraLegal: string }>();
  const prefixosExcluidos = new Set<string>();
  const penalidadesCapitulo: Array<{ prefixo: string; penalidade: number }> = [];
  let sobrescreveMaterial = false;

  if (!texto) {
    return {
      regrasAplicadas,
      ncmsBonus,
      prefixosExcluidos,
      penalidadesCapitulo,
      sobrescreveMaterial,
      expansoesVocabulario: [],
    };
  }

  for (const regra of REGRAS_NESH_ESTRUTURAIS) {
    if (!regra.inclui.test(texto)) continue;
    if (regra.exclui && regra.exclui.test(texto)) continue;

    regrasAplicadas.push({
      id: regra.id,
      regraLegal: regra.regraLegal,
      ncmsPreferenciais: regra.ncmsPreferenciais,
    });
    if (regra.sobrescreveMaterial) sobrescreveMaterial = true;

    regra.ncmsPreferenciais.forEach((ncm, pos) => {
      const bonus = BONUS_POR_POSICAO[Math.min(pos, BONUS_POR_POSICAO.length - 1)];
      const prev = ncmsBonus.get(ncm);
      if (!prev || bonus > prev.bonus) {
        ncmsBonus.set(ncm, { bonus, regraLegal: regra.regraLegal });
      }
    });

    if (regra.prefixosExcluidos) {
      for (const pref of regra.prefixosExcluidos) {
        prefixosExcluidos.add(pref);
      }
    }
  }

  for (const pen of CAPITULOS_PENALIZADOS_SEM_CONTEXTO) {
    if (pen.exigePresencaDe && !pen.exigePresencaDe.test(texto)) continue;
    if (!pen.desbloqueiaCom.test(texto)) {
      penalidadesCapitulo.push({ prefixo: pen.prefixo, penalidade: pen.penalidade });
    }
  }

  const words = texto.split(/[\s-]+/).filter(Boolean);
  const expSet = new Set<string>();
  for (const w of words) {
    const sinonimos = SINONIMOS_COMERCIAIS_NESH[w];
    if (sinonimos) {
      for (const s of sinonimos) expSet.add(s);
    }
  }

  return {
    regrasAplicadas,
    ncmsBonus,
    prefixosExcluidos,
    penalidadesCapitulo,
    sobrescreveMaterial,
    expansoesVocabulario: Array.from(expSet),
  };
}
