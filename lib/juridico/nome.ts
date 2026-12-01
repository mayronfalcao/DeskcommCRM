/**
 * Normalização de nome para casar a planilha (SEDEP) com quem chama no WhatsApp:
 * sem acento, maiúsculo, só letras e espaço único. "José  da Silva-Júnior" e
 * "JOSE DA SILVA JUNIOR" viram a mesma chave.
 */
export function normalizarNome(raw: string): string {
  return raw
    .normalize("NFD")
    .replace(/[̀-ͯ]/g, "")
    .toUpperCase()
    .replace(/[^A-Z\s]/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}

/** Texto para comparar com a lista bloqueada: minúsculo e sem acento. */
export function normalizarTexto(raw: string): string {
  return raw
    .normalize("NFD")
    .replace(/[̀-ͯ]/g, "")
    .toLowerCase()
    .replace(/\s+/g, " ")
    .trim();
}
