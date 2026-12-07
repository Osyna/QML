# npm scripts

Run these from the repository root with `npm run <name>`; `npm test` is shorthand for `npm run test`.

| Script | Command or purpose |
| --- | --- |
| `build` | Nest build followed by player and studio builds. |
| `build:studio` | Bundle the studio. |
| `build:player` | Bundle the player. |
| `openapi` | Build Nest and generate `openapi.json`. |
| `build:sdk` | Generate TypeScript types from `openapi.json` and build the client. |
| `build:core` | Compile the standalone core and copy its package metadata. |
| `migration:generate` | Generate a dual-dialect migration; pass a PascalCase name after `--` and set `PG_URL`. |
| `format` | Run Prettier in write mode on `src/**/*.ts`. |
| `start` | Start Nest. |
| `prestart:dev` | Build player and studio before `start:dev`. |
| `start:dev` | Start Nest in watch mode. |
| `start:debug` | Start Nest with debugger and watch mode. |
| `start:prod` | Run `dist/main`. |
| `lint` | Run ESLint with `--fix` on source, tests and SDK source. |
| `test` | Run Jest unit tests. |
| `test:watch` | Run Jest in watch mode. |
| `test:cov` | Run Jest with coverage. |
| `test:debug` | Run Jest serially under the Node inspector. |
| `test:e2e` | Build the player and studio bundles (`pretest:e2e`), then run the end-to-end Jest configuration. |
| `test:load` | Run the local load and webhook recovery test. |
| `test:contract` | Run the external-service contract suite serially. |
| `docs:dev` | Start the VitePress development server. |
| `docs:build` | Build the VitePress site. |
| `docs:check` | Check documentation contracts and marked QML examples. |
| `docs:api` | Generate the HTTP reference from `openapi.json`. |

See [development](/contributing/development), [testing](/contributing/testing) and [releasing](/contributing/releasing) for prerequisites.
