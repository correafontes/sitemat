// Utilitários de horário. Sem dependência de DOM.

export const DIAS = ['seg', 'ter', 'qua', 'qui', 'sex', 'sab'];

export const NOMES_DIA = {
  seg: 'Segunda-feira',
  ter: 'Terça-feira',
  qua: 'Quarta-feira',
  qui: 'Quinta-feira',
  sex: 'Sexta-feira',
  sab: 'Sábado'
};

export const ABREV_DIA = {
  seg: 'Seg',
  ter: 'Ter',
  qua: 'Qua',
  qui: 'Qui',
  sex: 'Sex',
  sab: 'Sáb'
};

const RX_HORA = /^([01]\d|2[0-3]):([0-5]\d)$/;

/** Converte "HH:MM" em minutos desde 00:00. Devolve NaN se o formato for inválido. */
export function paraMinutos(hhmm) {
  if (typeof hhmm !== 'string') return NaN;
  const m = RX_HORA.exec(hhmm);
  if (!m) return NaN;
  return Number(m[1]) * 60 + Number(m[2]);
}

export function horaValida(hhmm) {
  return !Number.isNaN(paraMinutos(hhmm));
}

/** Converte minutos em "HH:MM". */
export function deMinutos(min) {
  const h = Math.floor(min / 60);
  const m = min % 60;
  return String(h).padStart(2, '0') + ':' + String(m).padStart(2, '0');
}

/**
 * Regra de conflito: mesmo dia e inicioA < fimB e inicioB < fimA.
 * Uma aula que termina às 10:00 não conflita com outra que começa às 10:00.
 */
export function horariosConflitam(a, b) {
  if (!a || !b || a.dia !== b.dia) return false;
  const ia = paraMinutos(a.inicio);
  const fa = paraMinutos(a.fim);
  const ib = paraMinutos(b.inicio);
  const fb = paraMinutos(b.fim);
  if ([ia, fa, ib, fb].some(Number.isNaN)) return false;
  return ia < fb && ib < fa;
}

export function formatarHorario(h) {
  return `${ABREV_DIA[h.dia] ?? h.dia} ${h.inicio}\u2013${h.fim}`;
}

/** Texto curto com todos os encontros de uma turma, ex.: "Seg 08:00–10:00, Qua 08:00–10:00". */
export function formatarHorarios(horarios) {
  if (!horarios || horarios.length === 0) return 'sem horário publicado';
  return horarios.map(formatarHorario).join(', ');
}
