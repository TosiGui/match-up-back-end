# MatchUp — Handoff técnico (back-end + front-end)

> Documento de contexto para outra sessão de Claude Code.
> Estado verificado em **2026-08-18**, branch `main` dos dois repositórios.
>
> - Back-end: `/home/ixcsoft/projects/match-up-back-end` — HEAD `b7807ec`
> - Front-end: `/home/ixcsoft/projects/match-up-front-end` — HEAD `d83de81` (+ tela de admin, ainda não commitada)
>
> Os dois repos são **separados** (decisão consciente — sem monorepo). Ver `UNIFICATION_PLAN.md`
> no back-end para o histórico das decisões de arquitetura.

---

## 1. O que é o produto

App para organizar partidas amadoras de esporte (tênis / padel). Um usuário cria uma
partida (esporte, data/hora, local, nº máximo de jogadores), outros usuários pedem para
entrar, o organizador aceita ou recusa. Há suporte a partidas privadas (`isPrivate` +
`shareCode`), clubes, quadras, cidades, estatísticas de jogador, reputação e pagamentos.

Login via **Google OAuth** (`idToken` do Google trocado por um JWT próprio do back).
Existe um atalho de **dev-login por e-mail**, desligado automaticamente em produção.

---

## 2. Back-end — `match-up-back-end`

### Stack
| Item | Versão / escolha |
|---|---|
| Runtime | Node + `tsx` (ESM, `"type": "module"`) |
| HTTP | Fastify 5 (`@fastify/cors`, `@fastify/jwt`, `@fastify/cookie`) |
| ORM | Prisma 7 com driver adapter `@prisma/adapter-pg` (client gerado em `generated/prisma`) |
| Banco | PostgreSQL 16 |
| Cache | Redis (client `redis` v5) |
| Validação | Zod **v4** |
| Testes | Vitest |
| Gerenciador | **pnpm** — `pnpm-lock.yaml` e `pnpm-workspace.yaml` versionados (ver §5.3) |

### Layout

```
index.ts                    # bootstrap: resolve prisma+redis do container, conecta redis, sobe Fastify
prisma.config.ts            # config Prisma 7 (schema + migrations + datasource via env)
docker-compose.yaml         # postgres:16 (porta 5432, user/db=postgres, senha 1234) + redis:latest (6379)
lib/
  container.ts              # DI caseiro (Map<symbol, factory> com singletons). TOKENS.prisma / TOKENS.redis
  prisma.ts                 # createPrismaClient() — exige DATABASE_URL
  redis.ts                  # createRedisClient() / ensureRedisConnection()
src/
  app.ts                    # createApp(): CORS, JWT, decorator `authenticate`, /health, rotas, errorHandler Zod
  routes/                   # 1 arquivo por recurso; schemas Zod + tratamento de erro por rota
    index.ts                # registra users, cities, clubs, courts, matches, match-participants,
                            #   player-stats, user-reputations, payments
    auth.ts                 # /auth/google, /auth/dev-login (não-prod), /auth/me (protegida)
  controllers/              # 1 por recurso, com `Controller.resolve()` puxando do container
  services/                 # regra de negócio + acesso Prisma
  serializers/              # match-serializer.ts — converte objeto Prisma → DTO do front
scripts/
  seed.ts, seed-demo.ts     # popular banco
test/                       # specs Vitest por recurso
prisma/
  schema.prisma
  migrations/               # 3 migrations: create_tables, explanding_model, add_auth_and_match_privacy
```

### Arquitetura em camadas
`route (Zod + HTTP)` → `controller (.resolve() do container)` → `service (Prisma)` → `serializer (DTO)`.

O container em `lib/container.ts` é um DI mínimo escrito à mão: `registerSingleton(token, factory)`
+ `resolve<T>(token)`. Só `prisma` e `redis` estão registrados. Controllers/services usam o padrão
estático `X.resolve()` em vez de serem registrados no container.

### Modelo de dados (`prisma/schema.prisma`)

Enums: `Sport { TENNIS, PADEL }`, `MatchStatus { OPEN, FULL, CANCELED, FINISHED }`,
`ParticipantStatus { CONFIRMED, WAITING, LEFT, NO_SHOW }`, `PaymentStatus { PENDING, PAID, FAILED, REFUNDED }`,
`UserRole { USER, ADMIN }`.

Modelos: `User` (id uuid, name, phone?, email? unique, googleId? unique, avatar?, role),
`City`, `Club` (owner), `Court`, `Match` (organizer, city, court?, isPrivate, shareCode),
`MatchParticipant`, `PlayerStats`, `UserReputation`, `Payment`.

> ⚠️ O `generator client` gera em `../generated/prisma`, e `/generated/prisma` está no `.gitignore`.
> **`prisma generate` é obrigatório antes de qualquer `dev`, `test` ou deploy** — sem isso o
> import `"../generated/prisma/client"` quebra.

### Autenticação e autorização
- `POST /auth/google` — recebe `{ idToken }`, valida chamando `https://oauth2.googleapis.com/tokeninfo`,
  confere `aud` contra `GOOGLE_CLIENT_ID` (obrigatório em produção), faz find-or-create do usuário
  (por `googleId`, depois por `email`) e devolve `{ token, user }`. JWT com `expiresIn: 7d`.
- `POST /auth/dev-login` — recebe `{ email }`, cria/acha usuário e emite JWT. Só existe quando
  `NODE_ENV !== "production"` **e** `ENABLE_DEV_LOGIN !== "false"`.
- `GET /auth/me` — devolve o usuário do token, incluindo `role`.

O JWT carrega `{ id, email, role }`. Os guards ficam em **`src/auth/guards.ts`**:
`requireAuth` (401 sem token válido), `requireAdmin` (403 sem papel ADMIN) e os atalhos
`authOnly` / `adminOnly` usados como `preHandler` nas rotas. Como o `role` viaja no token,
promover/rebaixar alguém só vale a partir do próximo login.

**Só `/health` e `/auth/*` são públicos.** O restante da API exige token. Regras por recurso:

| Recurso | Leitura | Escrita |
|---|---|---|
| `matches` | autenticado | criar: qualquer autenticado (**`organizerId` vem do JWT**; `organizerIsPlaying` opcional, default `true`, já cria o dono como participante `CONFIRMED`); editar/apagar: organizador ou admin |
| `match-participants` | autenticado | entrar: em nome próprio, sempre como `WAITING`; mudar status: organizador ou admin (o próprio participante só consegue `LEFT`); remover: você mesmo, o organizador ou admin |
| `users` | autenticado | criar: admin; editar/apagar: você mesmo ou admin |
| `cities`, `clubs`, `courts` | autenticado | admin |
| `player-stats`, `user-reputations` | autenticado | admin |
| `payments` | só os próprios (admin vê todos) | criar: em nome próprio e sempre `PENDING`; confirmar/apagar: admin |

O papel vive em `User.role` (`UserRole { USER, ADMIN }`, default `USER`). O seed promove a
Alice (`alice@example.com`) a ADMIN para que exista alguém capaz de criar cidade/clube/quadra.

### CORS
Em produção: origem única = `FRONTEND_URL`. Em desenvolvimento: aceita qualquer `localhost`/`127.0.0.1`
em qualquer porta, e requisições sem `Origin` (curl). `credentials: true`.

### Variáveis de ambiente (`.env_sample`)
```
DATABASE_URL   # postgres
REDIS_URL      # default redis://localhost:6379
GOOGLE_CLIENT_ID
JWT_SECRET     # fallback inseguro "dev-secret-change-me" se ausente
FRONTEND_URL   # usado pelo CORS em produção
```
Não documentadas no sample mas lidas pelo código: `PORT` (default 3333), `NODE_ENV`, `ENABLE_DEV_LOGIN`.

### Rodar local
```bash
docker compose up -d
cp .env_sample .env          # ajustar DATABASE_URL para o compose:
                             # postgresql://postgres:1234@localhost:5432/postgres?schema=public
pnpm install
pnpm prisma migrate deploy   # ou migrate dev
pnpm prisma generate
pnpm tsx scripts/seed.ts     # cidades/clubes/quadras + usuários (Alice vira ADMIN)
pnpm dev                     # tsx index.ts → http://localhost:3333
pnpm test                    # vitest — 159 testes, verdes
```

Para bater na API em dev, pegue um token pelo dev-login:
```bash
curl -s -X POST localhost:3333/auth/dev-login \
  -H 'content-type: application/json' -d '{"email":"alice@example.com"}'   # ADMIN
curl -s localhost:3333/matches -H "authorization: Bearer <token>"
```

---

## 3. Front-end — `match-up-front-end`

### Stack
React 18 + Vite 5 (`@vitejs/plugin-react-swc`) + TypeScript + Tailwind + **shadcn/ui** (Radix)
+ TanStack Query + React Router 6 + axios + **Zod v3** (atenção: back usa v4) + Vitest/Testing Library.
**Capacitor 8** configurado para Android (`appId: com.gui.matchup`, `webDir: dist`).
Projeto originado no **Lovable** (`lovable-tagger` no modo dev, diretório `.lovable`).

### Layout
```
src/
  main.tsx, App.tsx         # providers: QueryClient > Tooltip > Theme > Router > Auth > Match
  lib/api.ts                # instância axios; baseURL = VITE_API_URL; interceptor injeta
                            #   Bearer de localStorage["matchup_token"]; em 401 limpa storage e vai para "/"
  services/                 # auth-service, match-service, location-service, stats-service
  contexts/
    AuthContext.tsx         # user/isAuthenticated/loading; loginWithGoogleToken, devLoginWithEmail, logout
                            #   sessão persistida em localStorage (matchup_token + matchup_user)
    MatchContext.tsx        # lista de partidas + ações (join/leave/handleRequest/update) via API
    ThemeContext.tsx        # dark mode
  pages/                    # LoginPage, HomePage, CreateMatchPage, MyMatchesPage,
                            #   MatchDetailPage, ManageRequestsPage, ProfilePage, AdminPage,
                            #   NotFound, Index
  components/               # AppLayout, MatchCard, NavLink + components/ui (shadcn)
  data/mock.ts              # mocks legados (a maior parte do app já usa a API)
  types/index.ts            # tipos espelhados do back (back/Prisma é a fonte da verdade)
```

### Rotas
`/` → LoginPage (ou redirect para `/home` se autenticado).
Protegidas por `ProtectedRoute` (checa `isAuthenticated`): `/home`, `/create`, `/my-matches`,
`/profile` (dentro de `AppLayout`), `/match/:id`, `/match/:id/requests`.
`/admin` tem guard próprio (`AdminRoute`, checa `isAdmin`) — ver §3.1.

### 3.1 Tela de administração (`/admin`)

CRUD de **cidades, clubes e quadras** — o catálogo que alimenta os selects de criar partida.
Antes dela esses dados só existiam via SQL ou curl.

- `AdminPage.tsx` — três abas (shadcn `Tabs`), cada uma com formulário (criar/editar no mesmo
  form, alternado por estado) e lista com editar/excluir. Exclusão passa por `AlertDialog`.
- `AdminRoute` em `App.tsx` e o item “Admin” na `AppLayout` aparecem só quando `isAdmin`.
- As escritas vivem em `services/location-service.ts`, junto das leituras que já existiam.
- `fetchClubs()` / `fetchCourts()` agora aceitam o filtro como **opcional** — sem argumento
  listam tudo, que é o que a tela de admin precisa.

**O guard do front é só cosmético**: quem manda é o `adminOnly` do back. A tela existe para não
oferecer um botão que responderia 403.

**`role` e cache de sessão**: o `AuthContext` mostra o usuário do `localStorage` na hora e depois
revalida com `GET /auth/me`, expondo `refreshing` durante a chamada. O `AdminRoute` espera esse
flag antes de decidir — sem isso, abrir `/admin` direto redirecionaria um admin legítimo para
`/home`, porque o cache antigo ainda não tem o papel.

**Pagamentos continuam sem interface**, de propósito: não existe fluxo de cobrança no produto,
e confirmar pagamento na mão sem ter como cobrar não resolve nada. A API está pronta (§2).

Testes em `src/test/AdminPage.test.tsx` (render, criar, confirmar exclusão, editar), com os
serviços e o `AuthContext` mockados.

### Envs
```
VITE_API_URL             # default http://localhost:3333
VITE_GOOGLE_CLIENT_ID    # vazio no .env atual → o app cai no dev-login por e-mail
```

### Rodar local
```bash
pnpm install
pnpm dev        # vite, porta 8080 (host "::")
pnpm test       # vitest run
pnpm build      # → dist/
```

---

## 4. Contrato entre os dois

- **Sessão**: Bearer token em `localStorage` (escolhido por compatibilidade com Capacitor/Android,
  não cookie). O back tem `@fastify/cookie` instalado mas não o usa para sessão.
- **Ator implícito**: `organizerId` (criar partida) e `userId` (entrar em partida, criar pagamento)
  **não fazem parte dos payloads** — vêm do JWT. No front isso é `CreateMatchPayload` sem
  `organizerId` e `joinMatch(matchId)` sem corpo.
- **Tipos**: duplicados nos dois lados de propósito. Back/Prisma é a fonte da verdade; o front
  espelha em `src/types/index.ts`.
- **Enums**: vocabulário canônico do back, em MAIÚSCULO.
- **Serialização**: `src/serializers/match-serializer.ts` no back converte o objeto Prisma para o
  formato que o front espera. Ao mudar o shape de `Match`, mexer nos dois lados.

---

## 5. Estado real / pontos de atenção

1. **`node_modules` vazios nos dois repos** ao clonar. O `~/.npmrc` global aponta para
   `registry.ixcsoft.com.br` (lento, com token). Use `--registry=https://registry.npmjs.org/`
   no install ou um `.npmrc` local — **não altere o global**.
2. ~~Nenhum lockfile versionado.~~ **Resolvido** — `pnpm-lock.yaml` saiu do `.gitignore` nos dois
   repos e está commitado. O front deixou de usar `bun.lockb` (removido); **o gerenciador oficial dos
   dois projetos é o pnpm**. `pnpm install --frozen-lockfile` funciona limpo nos dois.
3. **`generated/prisma` não é versionado** — rode `pnpm build` (que é `prisma generate`) antes de
   `dev`, `test` ou deploy.
   O pnpm 10+ bloqueia os postinstall de `@prisma/engines`/`esbuild`/`prisma` por padrão, e aí o
   `pnpm exec` falha com `ERR_PNPM_IGNORED_BUILDS`. A liberação está commitada em
   **`pnpm-workspace.yaml`** (nos dois repos), com `allowBuilds` (pnpm 11) e `onlyBuiltDependencies`
   (pnpm 10) para funcionar nas duas versões.
4. **O back roda via `tsx`, não compilado.** O `tsconfig.json` tem `noEmit: true` +
   `allowImportingTsExtensions`, e `src/app.ts` importa `"./routes/index.ts"` (com extensão `.ts`) e
   `"./routes/auth.js"` — um `tsc` direto não produz saída utilizável sem ajustes. Por isso `tsx` e
   `prisma` vivem em `dependencies` (e não em `devDependencies`): o processo de produção depende deles.
   Se um dia quiser compilar de verdade, é aqui que o trabalho começa.
5. ~~Rotas de negócio sem autenticação.~~ **Resolvido** — ver §2 (Autenticação e autorização).
   Todas as rotas fora de `/health` e `/auth/*` exigem token, e `organizerId`/`userId` passaram a
   ser derivados do JWT em vez de aceitos pelo body.
6. ~~`GOOGLE_CLIENT_ID` opcional na validação.~~ **Resolvido** — `verifyGoogleToken` agora falha
   explicitamente quando a env falta em produção. Em dev, sem a env, o `aud` continua sem conferência
   (intencional, para o dev-login funcionar).
7. ~~`JWT_SECRET` com fallback silencioso.~~ **Resolvido** — `createApp()` lança se `NODE_ENV=production`
   e a env não estiver setada. Em dev o fallback `"dev-secret-change-me"` continua.
8. ~~Redis como dependência dura no boot.~~ **Resolvido** — a conexão virou best-effort: sem `REDIS_URL`
   nem tentamos, e falha de conexão vira aviso. Nenhuma rota usa Redis hoje; **quando algo passar a
   depender dele, troque isso por uma falha dura** (`index.ts`, `connectRedis`).
9. Zod v4 no back e v3 no front — cuidado ao copiar schemas entre os projetos.
10. **Promover alguém a ADMIN** hoje é manual: `UPDATE "User" SET role='ADMIN' WHERE email=...`,
    ou rodar o seed (que promove a Alice). Não existe rota para isso — de propósito.
11. **Ainda em aberto**: `GET /matches` devolve inclusive as partidas privadas (`isPrivate`) para
    qualquer autenticado — o campo existe no schema mas não filtra nada. Autorização de *quem pode
    ver o quê* dentro de partidas privadas continua pendente.
12. **`VITE_*` é build-time.** Trocar `VITE_API_URL` ou `VITE_GOOGLE_CLIENT_ID` exige rebuild +
    redeploy do front; não adianta mudar a variável e reiniciar.
13. **Excluir do catálogo pode dar 500.** Cidade com clubes, clube com quadras ou quadra usada em
    partida esbarram na chave estrangeira do Postgres, e o erro sobe como 500 genérico. A tela de
    admin mostra uma mensagem provável, mas o back não distingue esse caso — se for incomodar,
    trate a violação de FK no service e devolva 409.

---

## 6. Deploy no Railway

A infraestrutura de deploy **já está no repositório**. Cada repo tem um `railway.json` e os scripts
que o Railway precisa. O que sobrou é trabalho de console/credencial, não de código.

### O que já está pronto (código)

**Back-end** — `railway.json`:
```json
build:  { builder: NIXPACKS, buildCommand: "pnpm build" }        // pnpm build = prisma generate
deploy: { preDeployCommand: "pnpm migrate:deploy",               // prisma migrate deploy
          startCommand: "pnpm start",                            // tsx index.ts
          healthcheckPath: "/health" }
```
- `pnpm-lock.yaml` versionado; `pnpm install --frozen-lockfile` roda limpo.
- `tsx` e `prisma` movidos para `dependencies` (o runtime depende dos dois — §5.4).
- `pnpm-workspace.yaml` versionado libera os postinstall do Prisma/esbuild (§5.3).
- Migrations rodam no **preDeploy**, não no start: não repetem a cada réplica/restart.
- `PORT` lido do ambiente e bind em `0.0.0.0`; healthcheck `/health`.
- Sobe sem Redis (§5.8) e **se recusa a subir sem `JWT_SECRET` em produção** (§5.7).

**Front-end** — `railway.json` + `"start": "serve -s dist -l ${PORT:-4173}"`.
O `-s` do `serve` é o fallback de SPA: `/home`, `/my-matches`, `/match/:id/requests` devolvem o
`index.html` em vez de 404 no refresh (verificado).

### O que falta (console do Railway / Google)

**Back-end**
- [ ] Provisionar **PostgreSQL** → ligar a `DATABASE_URL` do plugin no serviço.
- [ ] Setar `NODE_ENV=production`.
- [ ] Setar `JWT_SECRET` — gere um forte: `openssl rand -base64 48`.
- [ ] Setar `FRONTEND_URL` com a URL pública do front (é a **única** origem liberada no CORS).
- [ ] Setar `GOOGLE_CLIENT_ID` (obrigatório em produção).
- [ ] **Redis é opcional** — só provisione se for passar a usar; hoje nenhuma rota usa.
- [ ] Não setar `ENABLE_DEV_LOGIN` (com `NODE_ENV=production` a rota já some de qualquer jeito).

**Front-end**
- [ ] Setar `VITE_API_URL` com a URL pública do back **antes do build** (§5.12).
- [ ] Setar `VITE_GOOGLE_CLIENT_ID` com o Client ID real (hoje o `.env` local está vazio, o que faz
      o app cair no dev-login por e-mail — que não existe em produção).

**Google OAuth**
- [ ] Criar credencial OAuth 2.0 no Google Cloud Console.
- [ ] Autorizar as **origens JavaScript** (URL pública do front) e, se usar redirect, as redirect URIs.
- [ ] O mesmo Client ID vai nas duas pontas: `VITE_GOOGLE_CLIENT_ID` (front) e `GOOGLE_CLIENT_ID`
      (back, que usa para conferir o `aud` do idToken).

### Ordem de subida

1. Postgres primeiro (o back precisa da `DATABASE_URL` no preDeploy).
2. Back-end — anote a URL pública gerada.
3. Front-end com `VITE_API_URL` = URL do back.
4. Volte no back e ajuste `FRONTEND_URL` = URL do front. **Isto exige redeploy do back**, senão o
   CORS bloqueia o navegador.
5. Registre as duas URLs no Google Cloud Console.

### Antes de abrir para usuários reais
- [x] ~~Rotas sem auth~~ — guards em `src/auth/guards.ts`, atores derivados do JWT.
- [ ] Rodar o seed contra o banco de produção **ou** cadastrar cidades/clubes/quadras à mão: sem eles
      não dá para criar partida, e criar esses recursos pela API agora exige um ADMIN.
- [ ] Promover ao menos um usuário real a `ADMIN`:
      `UPDATE "User" SET role='ADMIN' WHERE email='...';`
- [ ] Decidir a regra de visibilidade de partidas privadas (§5.11).

---

## 7. Comandos úteis

```bash
# instalar sem mexer no ~/.npmrc global (vale para os dois repos)
pnpm install --registry=https://registry.npmjs.org/ --frozen-lockfile

# back
pnpm build              # prisma generate
pnpm migrate:deploy     # prisma migrate deploy
pnpm seed               # popula o banco (Alice vira ADMIN)
pnpm dev                # tsx index.ts → :3333
pnpm test               # 159 testes
pnpm typecheck

# front
pnpm dev                # vite → :8080
pnpm build              # → dist/
pnpm start              # serve -s dist (fallback de SPA), igual ao Railway
pnpm test
pnpm typecheck
```

## 8. Documentos relacionados
- `UNIFICATION_PLAN.md` (back-end) — plano em fases da unificação back↔front e o histórico das
  decisões de arquitetura. Boa parte já foi executada (auth, CORS, serializer, front consumindo API);
  vale reler as fases 6 (segurança), 7 (recursos órfãos) e 8 (mobile/limpeza), que continuam pendentes.
