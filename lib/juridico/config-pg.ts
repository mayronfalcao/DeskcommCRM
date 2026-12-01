import type pg from "pg";

import { configJuridica, configJuridicaSchema, type ConfigJuridica } from "./config";

/**
 * A configuração jurídica pelo `pg.Pool` do turno. Nunca lança: banco fora do ar
 * aqui desliga o módulo NESTE turno (o atendimento comum segue), em vez de
 * derrubar a resposta ao cliente.
 */
export async function carregarConfigJuridica(
  db: Pick<pg.Pool, "query">,
  tenantId: string,
): Promise<ConfigJuridica> {
  try {
    const { rows } = await db.query<{ settings: unknown }>(
      `select settings from organizations where id = $1`,
      [tenantId],
    );
    return configJuridica(rows[0]?.settings);
  } catch {
    return { ...configJuridicaSchema.parse({}), ativo: false };
  }
}
