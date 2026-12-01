-- manifest: Atendimento jurídico — vários processos por cliente (contato_processos) com vínculo provisório/confirmado, autorização e sigilo; identidade e telefones autorizados pelo escritório (juridico_clientes); planilha aguardando vínculo (processos_importados); cache de 12h do DataJud (processos_cache) e histórico das consultas sem movimentações (consultas_processuais).
-- 9594 — juridico_processos.
--
-- Regra que o schema sustenta: o agente só fala de um processo quando o ESCRITÓRIO
-- confirmou o vínculo, autorizou o acesso, validou a identidade e autorizou o
-- telefone. Nenhuma dessas colunas é escrita pelo agente — só pelas rotas da tela,
-- com papel de gerente ou acima.
--
-- Todas as tabelas são server-side only (molde da 9518): RLS ligada, sem policy e
-- sem grant de browser. Leitura e escrita pelo admin client filtrando a
-- organização da sessão, e pelo pool do job do agente filtrando a do job.

create table if not exists public.juridico_clientes (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null references public.organizations(id) on delete cascade,
  contact_id uuid not null references public.contacts(id) on delete cascade,
  identidade_validada boolean not null default false,
  telefones_autorizados text[] not null default '{}'::text[],
  validado_por uuid,
  validado_em timestamptz,
  observacao text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint juridico_clientes_validacao check ((identidade_validada = false) or (validado_em is not null)),
  constraint juridico_clientes_telefones check (array_length(telefones_autorizados, 1) is null or array_length(telefones_autorizados, 1) <= 10)
);
create unique index if not exists juridico_clientes_org_contato_uk
  on public.juridico_clientes (organization_id, contact_id);
comment on table public.juridico_clientes is
  'Identidade validada e telefones (E.164) autorizados pelo escritório para consulta processual. Só a tela escreve. Server-side only.';
alter table public.juridico_clientes enable row level security;
revoke all on public.juridico_clientes from anon, authenticated;
grant select, insert, update, delete on public.juridico_clientes to service_role;

create table if not exists public.contato_processos (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null references public.organizations(id) on delete cascade,
  contact_id uuid not null references public.contacts(id) on delete cascade,
  numero_processo text not null,
  tribunal text,
  parte_autora text,
  parte_re text,
  polo_representado text,
  situacao text not null default 'provisorio',
  acesso_autorizado boolean not null default false,
  segredo_justica text not null default 'nao_esclarecido',
  origem text not null default 'manual',
  confirmado_por uuid,
  confirmado_em timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint contato_processos_cnj check (numero_processo ~ '^[0-9]{20}$'),
  constraint contato_processos_polo check (polo_representado is null or polo_representado in ('ativo', 'passivo', 'terceiro')),
  constraint contato_processos_situacao check (situacao in ('provisorio', 'confirmado', 'desvinculado')),
  constraint contato_processos_segredo check (segredo_justica in ('nao', 'sim', 'nao_esclarecido')),
  constraint contato_processos_origem check (origem in ('manual', 'planilha')),
  constraint contato_processos_confirmacao check ((situacao <> 'confirmado') or (confirmado_em is not null))
);
create unique index if not exists contato_processos_org_contato_cnj_uk
  on public.contato_processos (organization_id, contact_id, numero_processo);
create index if not exists idx_contato_processos_cnj
  on public.contato_processos (organization_id, numero_processo);
create index if not exists idx_contato_processos_pendentes
  on public.contato_processos (organization_id, created_at desc)
  where situacao = 'provisorio';
comment on table public.contato_processos is
  'Processos de um cliente (vários, de tribunais diferentes). Vínculo pelo nome nasce provisório; só a tela confirma. Server-side only.';
alter table public.contato_processos enable row level security;
revoke all on public.contato_processos from anon, authenticated;
grant select, insert, update, delete on public.contato_processos to service_role;

create table if not exists public.processos_importados (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null references public.organizations(id) on delete cascade,
  nome_completo text not null,
  nome_original text not null,
  numero_processo text not null,
  tribunal text,
  vinculado boolean not null default false,
  contact_id uuid references public.contacts(id) on delete set null,
  vinculado_em timestamptz,
  created_at timestamptz not null default now(),
  constraint processos_importados_cnj check (numero_processo ~ '^[0-9]{20}$'),
  constraint processos_importados_nome_normalizado check (length(nome_completo) > 0),
  constraint processos_importados_vinculo check ((vinculado = false) or (vinculado_em is not null))
);
create unique index if not exists processos_importados_org_nome_cnj_uk
  on public.processos_importados (organization_id, nome_completo, numero_processo);
create index if not exists idx_processos_importados_busca
  on public.processos_importados (organization_id, nome_completo)
  where vinculado = false;
comment on table public.processos_importados is
  'Linhas da planilha de processos (ex.: SEDEP). nome_completo é normalizado (sem acento, maiúsculo). Aguardam vínculo. Server-side only.';
alter table public.processos_importados enable row level security;
revoke all on public.processos_importados from anon, authenticated;
grant select, insert, update, delete on public.processos_importados to service_role;

-- Cache por processo (dado público do DataJud), por organização. Guarda no
-- máximo 10 movimentações; vence em 12h e é apagado pela própria consulta.
create table if not exists public.processos_cache (
  organization_id uuid not null references public.organizations(id) on delete cascade,
  numero_processo text not null,
  tribunal text not null,
  classe text,
  movimentos jsonb not null default '[]'::jsonb,
  consultado_em timestamptz not null default now(),
  expira_em timestamptz not null,
  primary key (organization_id, numero_processo),
  constraint processos_cache_cnj check (numero_processo ~ '^[0-9]{20}$'),
  constraint processos_cache_teto check (jsonb_array_length(movimentos) <= 10)
);
create index if not exists idx_processos_cache_expira on public.processos_cache (expira_em);
comment on table public.processos_cache is
  'Cache temporário do DataJud: até 10 movimentações, validade de 12h. Limpável pela tela sem tocar em cadastro. Server-side only.';
alter table public.processos_cache enable row level security;
revoke all on public.processos_cache from anon, authenticated;
grant select, insert, update, delete on public.processos_cache to service_role;

-- Histórico das consultas: status, quem/onde e quando. NÃO guarda movimentações
-- (essas vivem só no cache, que vence).
create table if not exists public.consultas_processuais (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null references public.organizations(id) on delete cascade,
  contact_id uuid references public.contacts(id) on delete set null,
  contato_processo_id uuid references public.contato_processos(id) on delete set null,
  numero_processo text,
  tribunal text,
  status text not null,
  detalhe text,
  origem text not null default 'agente',
  usuario_id uuid,
  created_at timestamptz not null default now(),
  constraint consultas_processuais_origem check (origem in ('agente', 'tela'))
);
create index if not exists idx_consultas_processuais_contato
  on public.consultas_processuais (organization_id, contact_id, created_at desc);
create index if not exists idx_consultas_processuais_status
  on public.consultas_processuais (organization_id, status, created_at desc);
comment on table public.consultas_processuais is
  'Histórico das consultas processuais (status, sem movimentações). status é vocabulário aberto em lib/juridico/acesso.ts. Server-side only.';
alter table public.consultas_processuais enable row level security;
revoke all on public.consultas_processuais from anon, authenticated;
grant select, insert, update, delete on public.consultas_processuais to service_role;

notify pgrst, 'reload schema';
