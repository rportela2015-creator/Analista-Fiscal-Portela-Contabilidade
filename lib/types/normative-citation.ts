export interface NormativeCitation {
  id: string;
  norma: string;         // Ex: 'RICMS/PR - Decreto Estadual nº 7.871/2017'
  artigo: string;        // Ex: 'Art. 28, Inciso I, Alínea a'
  ementa: string;        // Ex: 'Diferimento parcial de ICMS nas operações internas...'
  linkOficial?: string;  // Link oficial (SEFA/PR ou Planalto)
  esfera?: 'estadual-pr' | 'federal' | 'municipal' | 'harmonizado-wco';
  statusVigencia?: 'vigente' | 'transicao' | 'revogado';
}

export interface CalculationStep {
  step: string;
  formula: string;
  result: string;
}
