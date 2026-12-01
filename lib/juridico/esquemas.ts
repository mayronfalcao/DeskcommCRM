import { z } from "zod";

/** Corpo de criação/edição de um processo do contato (rotas da aba "Processo Nº"). */
export const dadosDoProcessoSchema = z
  .object({
    numero_processo: z.string().trim().min(1).max(40),
    tribunal: z.string().trim().max(20).nullable(),
    parte_autora: z.string().trim().max(300).nullable(),
    parte_re: z.string().trim().max(300).nullable(),
    polo_representado: z.enum(["ativo", "passivo", "terceiro"]).nullable(),
    situacao: z.enum(["provisorio", "confirmado", "desvinculado"]),
    acesso_autorizado: z.boolean(),
    segredo_justica: z.enum(["nao", "sim", "nao_esclarecido"]),
  })
  .partial()
  .strict();
