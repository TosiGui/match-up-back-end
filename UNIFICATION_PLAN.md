# Plano de Ação — Unificação Match-Up (back-end ↔ front-end)

> Documento operacional para ser executado em outra sessão. Re-baseado na branch
> **`main`** dos dois repositórios (estado real em 2026-06-25):
> - `match-up-back-end` — Fastify 5 + Prisma 7 + PostgreSQL + Redis (Zod v4)
> - `match-up-front-end` — React 18 + Vite 5 + shadcn/ui + TanStack Query + Capacitor (Zod v3)
>
> Os dois repos ficam em `/home/ixcsoft/projects/`. Trabalhe sempre na branch `main`
> de cada um (ou crie branches a partir de `main`).

---

## ⚠️ Leia antes de começar

1. **Estado dos `node_modules`**: durante uma tentativa anterior (pacote de tipos
   compartilhado, depois abortada) os `node_modules` dos dois repos foram **purgados**
   e estão vazios/quebrados. O **primeiro passo** (Fase 0) é reinstalar.

2. **Registry npm**: o `~/.npmrc` global aponta para `registry.ixcsoft.com.br`
   (lento, com token de auth). **Não altere o `~/.npmrc` global.** Use o registry
   público nos installs com a flag `--registry=https://registry.npmjs.org/`
   (ou crie um `.npmrc` local em cada repo com `registry=https://registry.npmjs.org/`).

3. **Não use `CI=true` / `--frozen-lockfile`** nos primeiros installs: o lockfile do
   back está dessincronizado do `package.json` (referencia `@fastify/*` que não estão
   mais nas deps do `main`). Use `--no-frozen-lockfile` para regenerar.

4. **Pacote `@matchup/contract`**: existe um diretório `/home/ixcsoft/projects/match-up-contract`
   criado na tentativa abortada. **Decidimos duplicar tipos em vez de compartilhar pacote**,
   então ele pode ser **apagado** (ou mantido só como referência de contrato, sem ser
   dependência). Nenhum repo depende mais dele (as deps `file:` já foram removidas).

---

## Decisões já tomadas (carregar adiante)

| Decisão | Escolha |
|---|---|
| Estrutura | **Manter os 2 repos separados** (sem monorepo) |
| Tipos | **Duplicar** os tipos nos dois lados (sem pacote compartilhado). **Back/Prisma é a fonte da verdade**; o front espelha com um comentário no topo do arquivo. |
| Enums | Vocabulário canônico do back (MAIÚSCULO). |
| Sessão | **Bearer token no `localStorage`** (compatível com Capacitor/Android). |
| Registry | npm público nos installs. |

---

## Estado atual REAL (branch `main`)

### Back-end (`main`, HEAD `be44bb0`)
- API Fastify com **CRUD completo**: `users`, `cities`, `clubs`, `courts`, `matches`,
  `match-participants`, `player-stats`, `user-reputations`, `payments`.
- **NÃO tem** autenticação, **NÃO tem** CORS configurado, **NÃO tem** serializer.
- Respostas são **objetos Prisma crus** (`reply.send(match)` sem transformação).
- `prisma/schema.prisma`:
  - `enum Sport { VOLEI, PADEL }`  ← (atenção: VOLEI, não TENNIS)
  - `Match` **sem** `isPrivate` / `shareCode`.
  - `User` **sem** `avatar` / `googleId`.
- IDs de ator (`organizerId`, `userId`) chegam pelo **body**, não de JWT.
- Bug provável herdado: rota de participantes valida `z.enum(["pending","confirmed","declined"])`
  e faz `.toUpperCase()`, mas o enum Prisma é `CONFIRMED|WAITING|LEFT|NO_SHOW`
  → "pending"/"declined" viram valores inexistentes. **Verificar `src/routes/match-participants.ts`.**

### Front-end (`main`, HEAD `e6c54c4`)
- Protótipo React **100% mock** — usa `src/data/mock.ts`.
- **NÃO tem** `src/lib/api.ts` nem `src/services/`. Nenhuma chamada HTTP.
- `AuthContext`: login **fake** (qualquer email/senha funciona, seta `currentUser`).
- `MatchContext`: `useState(mockMatches)`; todas as mutações são locais.
- `TanStack Query` instalado (`QueryClientProvider`) mas **não usado**.
- `src/types/index.ts`: `Sport = "padel" | "tennis"`, `MatchStatus = "open"|"full"|"closed"`,
  `JoinRequest` com `RequestStatus = "pending"|"accepted"|"rejected"`, `Match` no formato
  **achatado** (`club`, `court`, `city`, `date`, `time`, `totalSlots`, `filledSlots`,
  `isPrivate`, `shareCode`, `participants`, `requests`).
- Capacitor/Android configurado.

### Resumo do gap
O back é uma API real sem auth/CORS/serializer; o front é um protótipo mock sem cliente
HTTP. **Eles nunca conversaram no `main`.** Toda a camada de integração precisa ser
construída — mas grande parte já existe nas branches abaixo.

---

## 🔁 Trabalho já pronto nas branches (NÃO perder — considerar cherry-pick)

Antes de reescrever do zero, **reaproveite** destas branches:

**Back-end**
- `authentication` (`f29d512`): Google OAuth + JWT + `@fastify/*`, **serializer**
  (Prisma → DTO achatado), privacidade de match (`isPrivate`/`shareCode`),
  `avatar`/`googleId` no `User`.
- `oauth-google` (`143a796`): JWT, Google APIs, plugins Fastify de cookie e **CORS**.

**Front-end**
- `authentication` (`e1eea30`): **cliente axios** (`src/lib/api.ts`), **services**
  (`auth-service`, `match-service`), login Google, `MatchContext` conectado à API.

> Estratégia recomendada: para cada fase abaixo, primeiro verificar o que a branch
> `authentication` já entrega (`git show authentication:<arquivo>` ou
> `git checkout authentication -- <arquivo>`), adaptar ao `main` e só então escrever
> o que faltar. Isso cumpre o requisito "não quero perder recursos".

---

## ❗ Divergências que exigem DECISÃO antes de codar

1. **Conjunto de esportes**: back `main` = `VOLEI|PADEL`; front = `padel|tennis`;
   branch `authentication` = `TENNIS|PADEL`. **Decidir o set oficial de esportes** e
   alinhar o enum do Prisma + os tipos do front + a UI. (Recomendo confirmar com o
   produto: é tênis+padel ou vôlei+padel? ou os três?)
2. **Login**: nenhum `main` tem auth real. A branch `authentication` usa **Google OAuth**;
   o front `main` tem form de **email/senha mock**. Decidir: adotar Google (já pronto na
   branch) ou implementar email/senha de verdade? (Recomendo Google, pois já existe.)
3. **Formato de Match**: manter o **DTO achatado** (serializer no back, como na branch
   `authentication`) — recomendado, pois a UI inteira do front já depende dele.

---

## Fases (executáveis, re-baseadas em `main`)

### Fase 0 — Saneamento do ambiente
**Objetivo:** repos instalados e rodando antes de qualquer mudança.

```bash
# Back
cd /home/ixcsoft/projects/match-up-back-end
pnpm install --no-frozen-lockfile --registry=https://registry.npmjs.org/

# Front
cd /home/ixcsoft/projects/match-up-front-end
pnpm install --no-frozen-lockfile --registry=https://registry.npmjs.org/
```

- [ ] Apagar (ou arquivar como referência) `/home/ixcsoft/projects/match-up-contract`.
- [ ] Conferir `.env` do back (DB Postgres + Redis) e subir infra (`docker-compose.yaml`).
- [ ] `pnpm dev` no back (porta 3333) e `pnpm dev` no front (Vite) — ambos sobem.
- [ ] **Decidir o conjunto de esportes** (divergência #1) — bloqueia Fases 2 e 3.

**Aceite:** os dois apps sobem localmente; lockfiles regenerados e consistentes.

---

### Fase 1 — Back: CORS + Autenticação
**Objetivo:** o front conseguir chamar o back e autenticar.

- [ ] Cherry-pick/adaptar de `oauth-google`/`authentication`: adicionar `@fastify/cors`,
      `@fastify/jwt` (e `@fastify/cookie` se for usar) ao `package.json` e ao `src/app.ts`.
- [ ] Configurar CORS com `origin` do front e `credentials`.
- [ ] Trazer `src/routes/auth.ts` + `src/services/auth-service.ts` (Google OAuth + JWT)
      da branch `authentication`.
- [ ] Migration Prisma: adicionar `avatar` e `googleId` ao `User` (necessários p/ Google).
- [ ] Decorator `authenticate` (preHandler de JWT).

**Aceite:** `POST /auth/google` retorna `{ token, user }`; `GET /auth/me` exige JWT;
front consegue fazer requisições cross-origin.

---

### Fase 2 — Back: Serializer/DTO + alinhar enums
**Objetivo:** o back devolver o formato que a UI consome.

- [ ] Trazer `src/serializers/match-serializer.ts` da branch `authentication` e usá-lo
      nas rotas de match (`GET /matches`, `GET /matches/:id`, `POST`, `PATCH`).
- [ ] Migration Prisma: adicionar `isPrivate` (default false) e `shareCode` ao `Match`.
- [ ] Ajustar `enum Sport` do Prisma para o conjunto decidido na Fase 0 (migration).
- [ ] **Decidir** se o DTO usa enums MAIÚSCULOS (back como fonte da verdade) e o front
      passa a usá-los, OU se o serializer mantém a tradução p/ minúsculo. (Recomendado:
      DTO com enums canônicos MAIÚSCULOS; front espelha.)

**Aceite:** `GET /matches` devolve o `MatchDTO` achatado (`club`, `court`, `city`,
`date`, `time`, `totalSlots`, `filledSlots`, `participants`, `requests`, ...).

---

### Fase 3 — Front: camada de API substituindo os mocks
**Objetivo:** o front consumir o back de verdade.

- [ ] Trazer de `authentication` (front): `src/lib/api.ts` (axios + interceptors de token),
      `src/services/auth-service.ts`, `src/services/match-service.ts`.
- [ ] Reescrever `AuthContext` para login real (Google) + persistir token no `localStorage`.
- [ ] Reescrever `MatchContext` para usar TanStack Query (já instalado) consumindo a API,
      removendo `mockMatches` como fonte.
- [ ] Atualizar `src/types/index.ts` para **espelhar** o contrato do back (enums do set
      decidido; comentário "fonte da verdade = back/Prisma").
- [ ] `.env` do front: `VITE_API_URL=http://localhost:3333`.

**Aceite:** Home lista partidas reais da API; login real funciona; sem leitura de `mock.ts`.

---

### Fase 4 — Fluxo de participantes/requests (status) ponta a ponta
**Objetivo:** solicitar → aceitar/rejeitar → entrar funcionando de verdade.

- [ ] Corrigir `src/routes/match-participants.ts` (back): usar o enum canônico
      `CONFIRMED|WAITING|LEFT|NO_SHOW` no `z.enum` e remover o `.toUpperCase()` improvisado.
- [ ] Definir semântica: entrar = criar participante `WAITING`; aceitar = `WAITING→CONFIRMED`;
      rejeitar = `WAITING→LEFT`.
- [ ] Front: `match-service` envia status canônico; `MatchContext` confia no refetch
      (remover/ajustar fallbacks otimistas que mascaram erro).

**Aceite:** solicitar/aceitar/rejeitar/sair persiste no banco e sobrevive a refresh.

---

### Fase 5 — Telas de seleção City/Club/Court + criar partida
**Objetivo:** criar partida com payload válido (back exige UUIDs).

- [ ] Back: endpoints `/cities`, `/clubs?cityId=`, `/courts?clubId=` já existem; revisar.
- [ ] Front `CreateMatchPage`: trocar inputs de texto por **selects encadeados**
      (City → Club → Court) consumindo esses endpoints; enviar `cityId`/`courtId` (UUID).

**Aceite:** criar partida pelo front gera payload válido e a partida aparece na Home.

---

### Fase 6 — Segurança
**Objetivo:** fechar rotas abertas e derivar ator do JWT.

- [ ] Adicionar `preHandler: authenticate` às rotas de negócio (deixar `/auth/google`
      e `/health` públicas).
- [ ] Derivar `organizerId`/`userId` do `request.user` (JWT), não do body.
- [ ] Autorização: só organizador cancela/edita partida e aceita/rejeita requests;
      só o próprio usuário sai.

**Aceite:** chamadas sem token retornam 401; não é possível agir como outro usuário.

---

### Fase 7 — Expor recursos órfãos do back (não perder recursos)
**Objetivo:** dar UI ao que o back já oferece.

- [ ] **PlayerStats** no `ProfilePage` (stats reais por esporte).
- [ ] **UserReputation** no perfil (no-shows/cancelamentos) + definir quando incrementar.
- [ ] **Payments**: decidir escopo (cobrança por partida) ou marcar fora de escopo v1.
- [ ] Enviar **motivo de remoção** de participante ao back (hoje a UI coleta e descarta).
- [ ] Avaliar `preferredSports` (existe no tipo do front; não existe no `User` do back).

**Aceite:** cada recurso do back tem consumidor no front ou está documentado como fora de escopo.

---

### Fase 8 — Mobile + limpeza + transversais
**Objetivo:** app Android funcional e pontas soltas fechadas.

- [ ] Google Sign-In **nativo** (plugin Capacitor) quando em ambiente nativo (a lib web
      `gsi/client` não funciona em WebView).
- [ ] `VITE_API_URL` apontando para host acessível pelo device (não `localhost`).
- [ ] Remover `src/data/mock.ts` do bundle de produção.
- [ ] Reativar `shareCode`: endpoint de "entrar por código" no back + validação.
- [ ] (Opcional) Gerar OpenAPI dos schemas Zod para validar contrato em CI.

**Aceite:** build Android funcional com login e consumo da API; sem mocks em produção.

---

## Ordem recomendada

`0 → 1 → 2 → 3 → 4 → 5 → 6 → 7 → 8`

As Fases 1–3 reconstroem a ponte (a maior parte vem por cherry-pick da branch
`authentication`). As Fases 4–5 destravam o uso real. Fase 6 antes de expor pagamentos.

## Riscos e atenções

- **Enum `Sport`**: mudar de `VOLEI` exige migration e alinhamento Prisma↔front↔UI;
  decidir cedo (Fase 0).
- **Cherry-pick entre branches**: as branches `authentication` podem ter divergido do
  `main` em outros pontos; trazer arquivo a arquivo e revisar conflitos.
- **Dados existentes** com enums/registros inválidos (efeito do bug de status) podem
  precisar de limpeza/migration.
- **Registry/lockfile**: sempre instalar via npm público e regenerar lockfile quando
  `package.json` mudar; não usar `--frozen-lockfile` enquanto estiverem dessincronizados.
- **Capacitor + OAuth**: maior incógnita técnica; isolar numa spike própria (Fase 8).

## Comandos úteis

```bash
# Ver um arquivo de outra branch sem trocar de branch
git show authentication:src/serializers/match-serializer.ts

# Trazer um arquivo específico de outra branch para a working tree
git checkout authentication -- src/serializers/match-serializer.ts

# Instalar usando o npm público (sem mexer no ~/.npmrc global)
pnpm install --no-frozen-lockfile --registry=https://registry.npmjs.org/
```
