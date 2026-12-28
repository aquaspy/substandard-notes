# Retro Notes web

Cliente web do Retro Notes, um fork do Standard Notes pinado em `9cd8ddcf6aca08cca504310ad3b3aa144dc93079` (web 3.203.7, snjs 2.212.12). O app foi enxutado para texto puro, tags planas, temas, 2FA TOTP, histórico e sincronização com o próprio servidor. Veja a atribuição e os pins em [`../UPSTREAM.md`](../UPSTREAM.md).

O cliente usa por padrão o servidor local em `http://localhost:3000`, definido em `packages/web/src/index.html`. O servidor é o home-server SQLite do repositório irmão `../server`; as instruções de configuração e subida estão em [`../server/packages/home-server/README.md`](../server/packages/home-server/README.md) e no [`../README.md`](../README.md) da raiz.

## Rodar localmente

Pré-requisitos: Node.js 22.14.0 e Yarn 3.2.1 via Corepack.

```bash
cd app
yarn install
yarn start:web
```

Abra `http://localhost:3001`. O servidor precisa estar no ar em `http://localhost:3000` para registrar conta e sincronizar.

## Testes e build

```bash
yarn workspace @standardnotes/web test
yarn build:web
```

## Licença e origem

Este código deriva de [standardnotes/app](https://github.com/standardnotes/app) e mantém a licença AGPL-3.0 em `LICENSE`. Os nomes internos dos pacotes `@standardnotes/*` foram preservados de propósito para reduzir divergência com o upstream. Se você distribuir o Retro Notes, as obrigações da AGPL-3.0 se aplicam ao código distribuído.
