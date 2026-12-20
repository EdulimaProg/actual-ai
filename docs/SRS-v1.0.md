# Actual AI Fork — Especificação de Requisitos de Software (SRS) v1.0

| Campo | Valor |
| --- | --- |
| Status | Rascunho para aprovação de produto e técnica |
| Data | 20 de dezembro de 2026 |
| Produto | Actual AI Fork |
| Base | Actual AI, sob licença MIT |
| Escopo inicial | Um orçamento e um administrador |

## 1. Visão, objetivo e limites

O Actual AI Fork é um serviço complementar ao Actual Budget que usa inteligência artificial e algoritmos determinísticos para organizar, analisar e automatizar tarefas financeiras com segurança. O Actual Budget permanece a fonte de verdade para transações, contas, categorias, beneficiários, regras e dashboards nativos.

O serviço não substituirá a interface financeira do Actual Budget nem manterá uma réplica integral do orçamento. O banco operacional do Fork registra somente configuração, propostas, execução, auditoria e controle operacional.

Estão fora do escopo da versão 1: modificação do código-fonte do Actual Budget, múltiplos orçamentos ativos, múltiplos perfis de usuário, exclusão automática de transações, alteração automática de valores ou datas, e vinculação automática de transferências ou cartões.

**Compatibilidade obrigatória.** A evolução não pode remover nem tornar obrigatória a interface web para executar o comportamento original. CLI, variáveis de ambiente existentes, imagem de container, agendamento por cron, classificação no início, sincronização e provedores já suportados permanecem compatíveis. Recursos operacionais novos são opt-in por configuração até que tenham fluxo de migração aprovado.

## 2. Atores e responsabilidades

| Ator | Responsabilidade |
| --- | --- |
| Administrador | Configura a integração, provedores e políticas; aprova/rejeita propostas; executa automações e consulta auditoria. |
| Actual Budget | Repositório autoritativo dos dados financeiros e dos recursos nativos. |
| Fork | Analisa dados, cria propostas, aplica operações permitidas e registra evidências. |
| Provedor de IA | Interpreta e sugere classificações, normalizações e relatórios; não calcula nem confirma resultados financeiros. |
| Agendador | Dispara execuções autorizadas, sem contornar as políticas de automação. |

## 3. Contexto e decisões arquiteturais

```text
Administrador -> Interface web -> Motor de propostas/políticas -> Adaptador da API Actual -> Actual Budget
                                      |                  |
                                      v                  v
                                   SQLite          Provedor de IA
```

**DA-01.** O Fork usará a API oficial `@actual-app/api` como integração prioritária. APIs internas ou campos não documentados não podem ser usados para alterar dados financeiros.

**DA-02.** A primeira versão suporta uma conexão de orçamento ativa e uma conta administradora. O modelo de dados deve conter uma chave de conexão de orçamento para viabilizar evolução posterior, mas a interface não expõe múltiplas conexões na versão 1.

**DA-03.** SQLite será a persistência operacional inicial. Dados financeiros completos não serão copiados para SQLite.

**DA-04.** Toda alteração no Actual será efetuada pelo Adaptador do Actual Budget; módulos de domínio não chamam a API diretamente.

**DA-05.** A lógica que calcula, valida, pontua, resolve conflitos e autoriza execução é determinística. A IA pode sugerir, justificar e estruturar pedidos, mas não é autoridade para resultados financeiros.

**DA-06.** A persistência SQLite é habilitada por configuração explícita de caminho. Sua ausência não bloqueia o fluxo original de CLI, cron ou container.

## 4. Requisitos funcionais

### 4.1 Categorização inteligente

| ID | Requisito | Prioridade | Critério de aceitação |
| --- | --- | --- | --- |
| RF-001 | Classificar transações sem categoria elegíveis. | MVP | Uma transação elegível recebe categoria existente somente quando a política automática permitir e a validação for aprovada. |
| RF-002 | Consultar categorias existentes antes de classificar. | MVP | A categoria aplicada pertence ao orçamento atual; não há criação para reutilizar categoria existente. |
| RF-003 | Gerar proposta de nova categoria quando nenhuma existente for adequada. | MVP | A proposta informa nome, grupo, tipo receita/despesa, justificativa e risco de duplicidade. |
| RF-004 | Criar e aplicar categorias de revisão “Não identificado”. | MVP | As categorias corretas são localizadas por identificador ou criadas de forma idempotente; nenhuma escrita ocorre em dryRun. |
| RF-005 | Encaminhar falhas válidas de classificação à revisão. | MVP | A transação recebe a categoria de revisão adequada, `#actual-ai-miss` em `notes` e justificativa operacional auditável. |
| RF-006 | Reprocessar transações classificadas como não identificadas. | MVP | A execução reanalisa somente transações elegíveis conforme política, sem sobrescrever edição manual. |
| RF-007 | Sugerir revisão de categorizações possivelmente incorretas. | P2 | A saída é uma proposta assistida com evidências; não altera transações automaticamente. |

**RN-001 — Categorias de revisão.** Deve existir a categoria de despesa `Não identificado` no grupo `Gastos não Identificados` e a categoria de receita `Receitas não Identificadas` no grupo de receitas nativo. A identificação deve usar IDs armazenados em `managed_resources`, não apenas nomes.

**RN-002 — Falha válida.** Falta de confiança, resposta sem categoria ou impossibilidade semântica são falhas de classificação. Timeout, erro de autenticação, limite de API, falha de sincronização ou erro de banco são falhas técnicas e não podem mover uma transação para “Não identificado”.

**RN-003 — Nota.** `#actual-ai-miss` é texto controlado no campo `notes`, compatível com o comportamento existente do Fork; não é uma entidade nativa de tag do Actual.

### 4.2 Beneficiários inteligentes

| ID | Requisito | Prioridade | Critério de aceitação |
| --- | --- | --- | --- |
| RF-008 | Identificar estabelecimentos a partir de beneficiários e descrições. | P2 | A análise considera `imported_payee`, beneficiário, descrição e contexto, sem depender da categoria. |
| RF-009 | Detectar beneficiários potencialmente duplicados. | P2 | Cada sugestão contém pontuação, evidências e risco de falso positivo. |
| RF-010 | Identificar redes comerciais equivalentes. | P2 | O agrupamento é separado da mesclagem e não altera o Actual por si só. |
| RF-011 | Sugerir normalização de nomes. | P2 | A proposta preserva o texto bancário original e indica o nome padronizado. |
| RF-012 | Mesclar beneficiários equivalentes de forma assistida. | P2 | A execução usa apenas o método oficial de mesclagem, após revalidação e auditoria. |
| RF-013 | Preservar descrições bancárias originais. | MVP | O Fork não altera `imported_payee` para normalizar beneficiários. |
| RF-014 | Analisar transações já categorizadas. | P2 | Transações categorizadas continuam elegíveis para análise de beneficiário, respeitando regras de conflito. |

**RN-004.** Beneficiários de transferência, identificados pela relação com conta, não podem ser mesclados com beneficiários comerciais. A reversão de mesclagem é **PENDENTE_DEFINICAO_TECNICA**; a interface não deve prometer reversão antes da homologação.

### 4.3 Correspondências automáticas

| ID | Requisito | Prioridade | Critério de aceitação |
| --- | --- | --- | --- |
| RF-015 | Sugerir transferências entre contas próprias. | P2 | A proposta apresenta os dois lançamentos e todas as evidências usadas. |
| RF-016 | Sugerir pagamentos de cartão de crédito. | P2 | A proposta diferencia pagamento de cartão de gasto comum e não altera valores ou datas. |
| RF-017 | Comparar valor, datas, sinais, contas, moeda e descrições. | P2 | A pontuação não depende apenas de valor e data quando houver ambiguidade. |
| RF-018 | Executar vínculo somente por mecanismo oficial homologado. | P2 | Sem mecanismo oficial, a funcionalidade encerra em sugestão confirmada, sem escrita no Actual. |
| RF-019 | Permitir confirmar ou rejeitar sugestões. | P2 | A decisão e sua justificativa ficam no histórico da proposta. |
| RF-020 | Memorizar correspondências rejeitadas. | P2 | Uma proposta materialmente idêntica é suprimida até existirem novas evidências relevantes. |

**RN-005.** `mergeTransactions` é proibido para esse módulo. Não se pode excluir lançamentos, modificar valores, datas ou saldos para forçar correspondências. Uma transação não pode participar de dois vínculos incompatíveis.

**PENDENTE_DEFINICAO_TECNICA:** janela de datas, tolerância de valor, tarifas, pagamentos parciais, moedas, contas elegíveis e mecanismo oficial para vincular lançamentos existentes.

### 4.4 Regras inteligentes

| ID | Requisito | Prioridade | Critério de aceitação |
| --- | --- | --- | --- |
| RF-021 | Consultar regras existentes antes de usar IA ou criar regra. | MVP | Regra aplicável existente é reutilizada e registrada na decisão. |
| RF-022 | Sugerir regras para reconhecimento de beneficiários. | P2 | A proposta mostra condições, ação, estágio, abrangência e exemplos afetados. |
| RF-023 | Sugerir regras de categorização. | P2 | A proposta identifica conflitos e não entra ativa sem aprovação no MVP. |
| RF-024 | Detectar padrões recorrentes. | P2 | O padrão é acompanhado de evidência quantitativa e amostra não sensível minimizada. |
| RF-025 | Reduzir chamadas de IA por regras e memória de decisões. | MVP | Execuções registram quando uma regra, cache ou rejeição evitou uma chamada externa. |

**RN-006.** Criação, ativação e aplicação retroativa de regra são assistidas na versão 1. O impacto retroativo deve ser simulado e mostrado antes da aprovação. Critérios de conflito e reversão são **PENDENTE_DEFINICAO**.

### 4.5 Relatórios inteligentes

| ID | Requisito | Prioridade | Critério de aceitação |
| --- | --- | --- | --- |
| RF-026 | Criar páginas e widgets nativos de dashboard quando suportados. | P2 | A página/widget é criado pela API oficial, identificado em `managed_resources` e auditado. |
| RF-027 | Configurar gráficos e indicadores suportados nativamente. | P2 | O tipo de widget é validado contra tipos homologados antes da escrita. |
| RF-028 | Organizar dashboards financeiros. | P2 | A alteração preserva widgets manuais e limita-se aos recursos geridos pelo Fork. |
| RF-029 | Disponibilizar relatório de gastos por beneficiário. | P2 | O resultado usa cálculo determinístico e informa período e filtros. |
| RF-030 | Disponibilizar relatório de receitas e despesas. | P2 | Valores são derivados diretamente dos dados do Actual, sem valor inventado pela IA. |
| RF-031 | Disponibilizar relatórios de pendências de revisão. | MVP | A interface lista itens por categoria de revisão, propostas e inconsistências pendentes. |
| RF-032 | Interpretar solicitações de relatórios em linguagem natural. | P2 | A IA produz uma especificação estruturada que é validada antes de executar cálculo ou criar widget. |

**RN-007.** Dashboards nativos são prioritários. A interface complementar só renderiza relatório quando a configuração não for representável de modo nativo. A compatibilidade de cada tipo de widget, filtro e agrupamento é **PENDENTE_DEFINICAO_TECNICA**.

### 4.6 Detecção de inconsistências

| ID | Requisito | Prioridade | Critério de aceitação |
| --- | --- | --- | --- |
| RF-033 | Detectar possíveis transações duplicadas. | P2 | A saída é uma suspeita com evidências; nenhuma transação é excluída. |
| RF-034 | Detectar transferências sem correspondência. | P2 | A suspeita não cria nem altera transferências automaticamente. |
| RF-035 | Detectar beneficiários inconsistentes. | P2 | A sugestão distingue inconsistência de simples variação de nome. |
| RF-036 | Sugerir correções de inconsistências. | P2 | Toda correção é assistida e considera rejeições anteriores. |

### 4.7 Gerenciamento e automação

| ID | Requisito | Prioridade | Critério de aceitação |
| --- | --- | --- | --- |
| RF-037 | Disponibilizar interface web complementar. | MVP | Um administrador autenticado acessa configurações, propostas, auditoria e execuções. |
| RF-038 | Sincronizar e consultar dados do Actual Budget. | MVP | Uma execução identifica falha de sincronização sem tratar transações como não identificadas. |
| RF-039 | Permitir execução manual de automações. | MVP | A execução recebe escopo, modo e identificador rastreável. |
| RF-040 | Permitir agendamento de automações. | MVP | Execuções sobrepostas da mesma política são bloqueadas ou coalescidas e o fato é auditado. |
| RF-041 | Disponibilizar dryRun. | MVP | Nenhuma chamada de escrita ao Actual ocorre; os resultados ficam marcados como simulação. |
| RF-042 | Configurar automações individualmente. | MVP | Cada automação possui modo, limites e agenda próprios. |
| RF-043 | Gerenciar provedores de IA. | MVP | Credenciais não são devolvidas pela API/UI nem registradas em logs. |
| RF-044 | Controlar limites e consumo de IA. | MVP | Limites de requisição/token são aplicados e o consumo por execução é registrado quando disponível. |
| RF-045 | Manter histórico e auditoria de operações. | MVP | Operações possuem estado, recursos afetados, responsável, justificativa, antes/depois relevante e resultado. |

## 5. Motor de propostas e políticas de automação

### 5.1 Estados e transições

Estados permitidos: `PENDING`, `APPROVED`, `REJECTED`, `STALE`, `EXECUTING`, `APPLIED`, `FAILED`, `CANCELLED`.

| Estado de origem | Transições permitidas |
| --- | --- |
| PENDING | APPROVED, REJECTED, CANCELLED, STALE |
| APPROVED | EXECUTING, STALE, CANCELLED |
| EXECUTING | APPLIED, FAILED |
| FAILED | APPROVED, CANCELLED, STALE |
| STALE, REJECTED, CANCELLED, APPLIED | Nenhuma execução; nova análise deve gerar nova proposta |

**RN-008.** Antes de `EXECUTING`, o Fork consulta novamente os recursos e compara somente os campos relevantes definidos pelo tipo de proposta. Havendo divergência relevante, marca `STALE`; a aprovação anterior não é reutilizada.

**RN-009.** Uma chave de idempotência deve representar tipo de operação, orçamento, recursos-alvo, versão/estado relevante e política aplicada. Uma proposta `APPLIED` não pode produzir nova escrita com a mesma chave.

**RN-010.** No modo automático, uma política aprova apenas operações explicitamente elegíveis. Ambiguidade, conflito, baixa confiança ou operação proibida gera `PENDING` para revisão humana.

**RN-010A — Evidência de IA.** Confiança declarada pelo modelo não é critério suficiente para autorização. A política deve avaliar evidências verificáveis, regras determinísticas, histórico, ambiguidade, rejeições anteriores e limites de segurança.

### 5.2 Modos por automação

| Modo | Comportamento |
| --- | --- |
| Desativado | Não analisa, não gera proposta e não altera recursos. |
| Assistido | Analisa, gera `PENDING` e executa somente após aprovação e revalidação. |
| Automático | Analisa, aplica política determinística, aprova somente itens elegíveis, revalida e executa. |

Política inicial: categorização sem categoria, categorias de revisão e detecção de inconsistências podem analisar automaticamente; somente as duas primeiras podem escrever automaticamente. Criação de categoria comum, normalização/mesclagem de beneficiário, regra, efeito retroativo, correspondência e criação de relatório iniciam assistidas. Mesclagem, vínculos e regras financeiras não são automáticos na versão 1.

## 6. Persistência operacional e retenção

| Entidade conceitual | Finalidade |
| --- | --- |
| settings, budget_connections, automation_policies | Configuração e política por conexão. |
| proposals, proposal_events | Proposta, conteúdo versionado e transições. |
| executions, execution_items | Rastreio de disparos e resultados individuais. |
| audit_logs | Registro imutável de operações relevantes. |
| rejected_matches | Supressão de sugestões rejeitadas. |
| managed_resources | IDs e metadados de recursos criados/geridos pelo Fork. |
| provider_usage | Consumo, limite e falha por provedor. |
| schedules, backup_records | Agendamentos e evidência de backup/recuperação. |

| Dado | Retenção inicial |
| --- | --- |
| Auditoria e propostas aprovadas/rejeitadas | Até exclusão explícita autorizada |
| Correspondências rejeitadas | Até exclusão explícita autorizada |
| Logs técnicos | 30 dias |
| Uso de IA | 365 dias |
| Execuções sem escrita | 90 dias |
| Referências de backups operacionais | 30 dias |

**RN-011.** Retenção configurável não pode eliminar evidência necessária à idempotência, prevenção de repetição ou integridade de auditoria.

## 7. DryRun, auditoria e recuperação

**RN-012 — DryRun.** Pode ler dados do Actual, chamar IA, executar análises e gravar resultado operacional local como simulação. É proibido criar, atualizar, mesclar, excluir ou escrever qualquer recurso no Actual, inclusive categorias, transações, beneficiários, regras, dashboards e widgets. Uma proposta simulada não pode ser executada sem nova geração, validação e autorização.

**RN-013 — Auditoria.** Para toda escrita ou tentativa de escrita, registrar: ID de operação e proposta, data/hora, modo, origem da aprovação, justificativa, recursos afetados, estado anterior/posterior relevante, resultado, erro, provedor e consumo quando disponíveis. Credenciais e conteúdo financeiro não necessário não podem constar em log.

**RN-014 — Falhas parciais.** Uma execução persistirá o resultado por item antes de prosseguir. Em nova tentativa, itens já aplicados são deduplicados pela chave de idempotência; itens não aplicados passam por nova revalidação.

**RN-015 — Recuperação.** Antes de uma operação sensível, o Fork registra evidência do estado anterior e executa backup somente por mecanismo validado. Não haverá promessa de reversão automática até homologação por tipo de operação.

**RN-016 — Reconciliação após interrupção.** Antes de repetir uma operação que estava em execução, o Fork consulta o recurso no Actual Budget. Se o estado real já corresponder ao estado pretendido, registra a operação como aplicada; caso contrário, revalida a proposta antes de nova tentativa. A idempotência não pode depender somente de SQLite.

**RN-017 — Dados não confiáveis para IA.** Descrições bancárias, `imported_payee`, beneficiários, notas e outros dados financeiros são conteúdo não confiável. O prompt deve delimitá-los como dados, proibir que sejam interpretados como instruções e validar a resposta por esquema e políticas antes de qualquer operação.

## 8. Requisitos não funcionais

| ID | Requisito | Critério de aceitação |
| --- | --- | --- |
| RNF-001 | Segurança de credenciais | Chaves são armazenadas de forma protegida e nunca retornadas pela interface/API. |
| RNF-002 | Privacidade | O payload externo contém somente os campos necessários ao caso; o uso de provedor local é suportado. |
| RNF-003 | Integridade | O Fork não altera automaticamente valores, datas, saldos nem exclui transações. |
| RNF-004 | Concorrência | Não há duas execuções concorrentes que alterem o mesmo recurso de modo incompatível. |
| RNF-005 | Observabilidade | Toda execução possui ID correlacionável, estado e diagnóstico sem dados sensíveis desnecessários. |
| RNF-006 | Compatibilidade | A imagem é testada em AMD64 e ARM64; a versão da API é validada na inicialização/CI. |
| RNF-007 | Portabilidade | Instalação documentada para Docker, Portainer e Umbrel. |
| RNF-008 | Licença | Arquivos, avisos e distribuição preservam MIT e atribuição exigida pelo projeto-base. |
| RNF-009 | Migrações | SQLite evolui por migrações versionadas, reversíveis quando tecnicamente possível e testadas em atualização. |
| RNF-010 | Autenticação | Interface exige autenticação do administrador; sessão e credenciais seguem política definida antes da implementação. |
| RNF-011 | Compatibilidade legada | CLI, cron, variáveis e provedores existentes funcionam sem exigir interface web ou banco operacional configurado. |

## 9. Contratos de integração

### 9.1 Actual Budget

O adaptador deve encapsular inicialização, download/sincronização, leitura e escrita. Os contratos de escrita relevantes incluem atualização de transação, criação/atualização de categoria, leitura/criação/atualização de regras, operações de beneficiário e gerenciamento de dashboards. Toda capacidade depende da versão efetivamente instalada de `@actual-app/api` e de teste de integração.

### 9.2 Provedores de IA

Entrada: dados mínimos de transação e contexto autorizado, categorias/regras candidatas e instrução estruturada. Saída: objeto validado por esquema contendo decisão, confiança, justificativa e, quando aplicável, IDs conhecidos. Resposta fora do esquema, timeout, limite ou erro do provedor gera falha técnica, nunca classificação “Não identificado”.

### 9.3 Interface web

A interface expõe somente operações administrativas: configuração, execução, consulta, aprovação/rejeição e auditoria. Dados sensíveis e segredos não são devolvidos. Uma ação de aprovação exige o ID e a versão da proposta; uma proposta `STALE` retorna conflito e não pode ser executada.

## 10. Cenários de aceitação prioritários

1. **Categorização válida:** transação sem categoria, sem alteração manual, recebe categoria existente permitida pela política; a auditoria contém a decisão e a chave de idempotência.
2. **Falha técnica:** IA retorna timeout; a transação mantém categoria e notas financeiras inalteradas, e a execução registra falha técnica.
3. **Não identificado:** IA retorna impossibilidade válida; a transação recebe a categoria de despesa ou receita correta e `#actual-ai-miss` em `notes`; em dryRun, somente a simulação é registrada.
4. **Conflito manual:** administrador altera a categoria após proposta; tentativa de execução marca a proposta `STALE` e não sobrescreve o Actual.
5. **Rejeição de correspondência:** administrador rejeita a sugestão; a mesma evidência não gera nova proposta repetitiva.
6. **Mesclagem assistida:** a proposta mostra origem, destino, impacto e justificativa; sem aprovação, nenhum beneficiário é mesclado.
7. **Relatório por linguagem natural:** IA estrutura o pedido; cálculo e filtros são determinísticos e valores exibidos correspondem ao Actual.
8. **Falha parcial:** primeiro item é aplicado e o segundo falha; nova tentativa não repete o primeiro e revalida o segundo.

## 11. Estratégia de testes

| Camada | Cobertura mínima |
| --- | --- |
| Unitário | Políticas, transições, idempotência, comparação de estado, classificação de falha, pontuação e retenção. |
| Integração | Adaptador do Actual, SQLite/migrações, provedores simulados, escrita bloqueada em dryRun e auditoria. |
| Contrato | Esquemas de resposta de IA e capacidades da versão suportada de `@actual-app/api`. |
| End-to-end | Login administrativo, configuração, proposta, aprovação, revalidação, execução e consulta de auditoria. |
| Segurança | Segredos ausentes de respostas/logs, autenticação, autorização e minimização de payload. |
| Regressão | Funcionalidades originais de categorização, reprocessamento, agendamento e provedores existentes. |
| Plataforma | Imagem Docker em ARM64 e AMD64, incluindo instalação no Umbrel. |

## 12. Priorização e dependências

### 12.1 Ordem de processamento integrada

Quando todas as automações estiverem habilitadas, a ordem é: sincronizar com o Actual Budget; identificar correspondências; normalizar beneficiários; aplicar regras existentes; categorizar por IA; detectar inconsistências; atualizar relatórios; sincronizar novamente e registrar auditoria final. Cada módulo também pode ser executado individualmente, desde que suas dependências e políticas sejam satisfeitas.

| Etapa | Entrega | Depende de |
| --- | --- | --- |
| 1 | Fundação: adaptador, autenticação, SQLite, migrações, configurações e validação de versão. | Decisões de autenticação e segredo. |
| 2 | Motor de propostas, política, auditoria, locks e dryRun. | Etapa 1. |
| 3 | Categorização, revisão e reprocessamento. | Etapa 2. |
| 4 | Beneficiários inteligentes. | Etapas 1 e 2; homologação de mesclagem. |
| 5 | Correspondências em modo sugestão. | Etapa 2; validação do mecanismo oficial de vínculo. |
| 6 | Regras inteligentes assistidas. | Etapas 2 e 3. |
| 7 | Dashboards e relatórios. | Etapas 1 e 2; homologação de widgets. |
| 8 | Inconsistências e correções assistidas. | Etapas 3 a 6. |
| 9 | Homologação e distribuição. | Todas as entregas planejadas. |

## 13. Questões pendentes e bloqueios de implementação

| ID | Decisão pendente | Impacto |
| --- | --- | --- |
| PD-01 | Mecanismo de autenticação, recuperação de acesso e armazenamento de sessão. | Bloqueia a interface administrativa. |
| PD-02 | **RESOLVIDA:** grupo de despesa `Gastos não Identificados`, categoria `Não identificado` e categoria de receita `Receitas não Identificadas`. | Libera RF-004; a política para categoria já existente segue coberta por idempotência. |
| PD-03 | Critério de confiança e intervalo de reprocessamento de “Não identificado”. | Bloqueia automatização fina de RF-005/RF-006. |
| PD-04 | Mecanismo oficial para vincular transações existentes como transferência/cartão. | Bloqueia escrita de RF-018; sugestões não são bloqueadas. |
| PD-05 | Reversibilidade de mesclagem e de operações de regra. | Limita execução de RF-012 e RF-023. |
| PD-06 | Tipos de widgets, filtros e agrupamentos homologados. | Limita RF-026 a RF-032. |
| PD-07 | Política de backup, recuperação e retenção aprovada. | Bloqueia operações sensíveis em produção. |
| PD-08 | Critérios exatos de equivalência de beneficiário e de correspondência. | Bloqueia automatização dos módulos 2 e 3. |

## 14. Matriz de rastreabilidade resumida

| Origem funcional | Requisitos SRS | Regras relacionadas |
| --- | --- | --- |
| Categorização inteligente | RF-001 a RF-007 | RN-001 a RN-003, RN-008 a RN-012 |
| Beneficiários inteligentes | RF-008 a RF-014 | RN-004, RN-008 a RN-015 |
| Correspondências automáticas | RF-015 a RF-020 | RN-005, RN-008 a RN-015 |
| Regras inteligentes | RF-021 a RF-025 | RN-006, RN-008 a RN-015 |
| Relatórios inteligentes | RF-026 a RF-032 | RN-007, RN-008 a RN-015 |
| Inconsistências | RF-033 a RF-036 | RN-008 a RN-015 |
| Gerenciamento e automação | RF-037 a RF-045 | RN-008 a RN-015, RNF-001 a RNF-010 |

| Compatibilidade, recuperação e segurança de IA | RF-037 a RF-045 e todos os módulos que alteram o Actual | DA-06, RN-010A, RN-016, RN-017, RNF-011 |

## 15. Referências

- Actual AI: <https://github.com/sakowicz/actual-ai>
- Actual Budget: <https://github.com/actualbudget/actual>
- API oficial: <https://actualbudget.org/docs/api/reference/>
- Métodos da API 26.12.0: <https://github.com/actualbudget/actual/blob/v26.12.0/packages/api/methods.ts>
- Sure Finance: <https://github.com/we-promise/sure>
