/**
 * Инфраструктурный бутстрап на настоящей доске: карточку держат, бутстрап-карточку
 * создают один раз, а слияние бутстрапа освобождает очередь (design
 * 2026-12-13 §4.4).
 *
 * Контракт, который закрепляют эти кейсы:
 *
 * - карточка с включённым тест-гейтом в режиме `auto` НЕ запускается, когда
 *   проб паспорта базовой ветки отвечает `missing` или `broken`: запуск
 *   отказывает кодом `test-infra`, карточка ждёт в своей планировочной колонке
 *   (колонки не меняются), и доска создаёт РОВНО ОДНУ корневую bootstrap-карту
 *   с тегом `test-infra-bootstrap`, брифом на английском и ссылкой на
 *   ожидающую карточку;
 * - дедупликация: вторая удержанная карчка того же ватспейса не создаёт второй
 *   открытой bootstrap-карты — она лишь дописывается в связанные;
 * - освобождение: когда bootstrap-карта сливается в базовую ветку и проб
 *   отвечает `ready`, ожидающие карты снимаются с ожидания (поле и метка
 *   уходят) и запускаются как обычно;
 * - режим `off` и ответ `no-code` пропускают запуск без держания: доска не
 *   пишет в репозиторий ничего и не создаёт карт;
 * - сама доска файлов репозитория не создаёт никогда — только карту.
 *
 * Сценарий идёт против НАСТОЯЩЕЙ доски (настоящий реестр, настоящий сервис
 * host, настоящий git) со скриптованным DSH-хостом; проб — настоящий, он
 * читает базовую ветку того же временного репозитория.
 */
import { afterEach, describe, expect, it } from 'vitest'
import {
  apply,
  card,
  cleanup,
  readOn,
  respond,
  scenario,
  settle,
  waitForCard,
  type WorkflowScenario,
} from './harness/workflow.ts'
import { REPOSITORY_TEST_TIMEOUT_MS } from './harness/repository.ts'
import {
  isTestInfraBootstrapCard,
  isWaitingForTestInfra,
  TEST_INFRA_WAITING_TAG,
} from '../src/core/test-infra-queue.ts'
import { testInfraBootstrapBrief } from '../src/core/test-infra-brief.ts'
import type { TaskRecord } from '../src/core/tasks.ts'

/** Открытые сценарии: каждый из них закрывается в конце кейса. */
const open: WorkflowScenario[] = []

afterEach(() => {
  for (const live of open.splice(0)) cleanup(live)
})

/**
 * Сценарий, который держит карты: режим `auto`, карточка должна тестироваться,
 * и базовая ветка держит код (stack-маркер), но не держит паспорта.
 *
 * @returns сценарий с карточкой `card-1` в репозитории, где есть `package.json`.
 */
function autoScenarioWithCode(): WorkflowScenario {
  const live = scenario({ testMode: 'auto', testInfraMode: 'auto' })
  open.push(live)
  live.repository.writeFile(live.repository.repo, 'package.json', '{ "name": "widget" }\n')
  live.repository.commitAll(live.repository.repo, 'chore: add the stack marker')
  return live
}

/** Все bootstrap-карты доски, в порядке создания. */
function bootstrapCards(live: WorkflowScenario): TaskRecord[] {
  return live.ledger.allTasks().filter(isTestInfraBootstrapCard)
}

/**
 * Довести bootstrap-карту до слияния: её прогон пишет в свою ветку валидный
 * паспорт и объявленный runner — то, за чем карта и стояла.
 *
 * @param live - сценарий.
 * @param bootstrapId - id открытой bootstrap-карты.
 */
async function landTheBootstrap(live: WorkflowScenario, bootstrapId: string): Promise<void> {
  apply(live, { kind: 'run', taskId: bootstrapId })
  await settle()
  const bootstrap = live.ledger.getTask(bootstrapId)
  const sessionId = bootstrap?.executions.at(-1)?.sessionId
  if (sessionId === undefined) throw new Error('the bootstrap run opened no session')
  const opened = live.host.creates.find(create => create.sessionId === sessionId)
  const checkout = opened?.cwd ?? live.repository.repo
  live.repository.writeFile(checkout, '.dsh-tasks-flow/test.json',
    '{"command":"node tests/run.js","reportPath":".dsh-tasks-flow/report.json","timeoutMinutes":5,"runner":"tests/run.js"}')
  live.repository.writeFile(checkout, 'tests/run.js', 'process.exit(0)\n')
  // The passport lives in the board's own directory, which the repository hides
  // with a LOCAL exclude: a real run follows the brief and force-adds it, and a
  // plain `git add -A` would silently skip it. The test does the same.
  live.repository.git(checkout, ['add', '-f', '--', '.dsh-tasks-flow/test.json'])
  live.repository.commitAll(checkout, 'feat: give the project a test passport')
  apply(live, {
    kind: 'report-result',
    taskId: bootstrapId,
    operation: 'record',
    record: {
      resultId: 'result-bootstrap',
      summary: 'the passport and its runner are committed',
      steps: ['wrote .dsh-tasks-flow/test.json'],
      files: ['.dsh-tasks-flow/test.json'],
      commits: ['feat: give the project a test passport'],
    },
  })
  await respond(live, sessionId, 'completed', { text: 'the infrastructure is in place' })
}

describe('test-infrastructure bootstrap', () => {
  it('operator sees a card held and one bootstrap card created when the passport is missing',
    async () => {
      // Given the auto mode over a base branch that carries code but no passport.
      const live = autoScenarioWithCode()
      // When the operator runs a card that owes a test.
      expect(() => apply(live, { kind: 'run', taskId: live.cardId })).toThrow(/test-infra/)
      await settle()

      // Then the held card waits in its planning column, marked with state and tag.
      const held = card(live)
      expect(held.status).toBe('todo')
      expect(isWaitingForTestInfra(held)).toBe(true)
      expect((held.tags ?? []).map(tag => tag.name)).toContain(TEST_INFRA_WAITING_TAG)
      expect(held.testInfraWait?.workspaceId).toBe(live.workspaceId)

      // The launch was refused BEFORE any session: the card did not run and
      // could not run the project tests.
      expect(live.host.creates.length).toBe(0)

      // Exactly one bootstrap card, root, carrying the English brief and the
      // link back to the waiting card.
      const bootstraps = bootstrapCards(live)
      expect(bootstraps.length).toBe(1)
      const bootstrap = bootstraps[0] as TaskRecord
      expect(bootstrap.parentId).toBeUndefined()
      expect(bootstrap.type).toBe('task')
      expect(bootstrap.title).toBe(testInfraBootstrapBrief({
        projectName: 'Project',
        probe: { status: 'missing' },
        waitingCard: { id: live.cardId, title: held.title },
      }).title)
      expect(bootstrap.prompt).toContain('TASKS_FLOW_TEST_REPORT')
      expect(bootstrap.prompt).toContain('.dsh-tasks-flow/test.json')
      expect(bootstrap.prompt).toContain('AGENTS.md')
      expect(bootstrap.testMode).toBe('off')
      expect(bootstrap.relatedTaskIds ?? []).toContain(live.cardId)

      // The board wrote nothing into the repository: no passport appeared.
      expect(readOn(live, live.repository.branch, '.dsh-tasks-flow/test.json')).toBeUndefined()
    }, REPOSITORY_TEST_TIMEOUT_MS)

  it('operator sees a second held card reuse the open bootstrap card instead of creating another',
    async () => {
      // Given a workspace whose first card is already held with its bootstrap card.
      const live = autoScenarioWithCode()
      expect(() => apply(live, { kind: 'run', taskId: live.cardId })).toThrow(/test-infra/)
      await settle()
      const bootstrapId = (bootstrapCards(live)[0] as TaskRecord).id

      // When a second card of the same workspace is held the same way.
      live.ledger.applyRequest('seed-card-2', {
        kind: 'create',
        id: 'card-2',
        input: {
          title: 'Polish the widget',
          description: '',
          prompt: 'do the second work',
          workspaceId: live.workspaceId,
          isolationMode: 'off',
          testMode: 'auto',
        },
      })
      expect(() => apply(live, { kind: 'run', taskId: 'card-2' })).toThrow(/test-infra/)
      await settle()

      // Then still one bootstrap card carries the work, and it knows both waiters.
      expect(bootstrapCards(live).length).toBe(1)
      expect(isWaitingForTestInfra(live.ledger.getTask('card-2') as TaskRecord)).toBe(true)
      expect((live.ledger.getTask(bootstrapId) as TaskRecord).relatedTaskIds).toEqual(
        expect.arrayContaining([live.cardId, 'card-2']))
    }, REPOSITORY_TEST_TIMEOUT_MS)

  it('operator sees the waiting card released and started once the bootstrap card merges',
    async () => {
      // Given a card held for the missing passport, with its bootstrap card open.
      const live = autoScenarioWithCode()
      expect(() => apply(live, { kind: 'run', taskId: live.cardId })).toThrow(/test-infra/)
      await settle()
      const bootstrapId = (bootstrapCards(live)[0] as TaskRecord).id

      // When the bootstrap card runs and its branch merges into the base branch.
      await landTheBootstrap(live, bootstrapId)

      // Then the merge moved the passport into the base branch, the wait is gone,
      // and the card runs as it was told to.
      const released = await waitForCard(live, task => task.testInfraWait === undefined
        && task.executions.length > 0, { timeoutMs: 30_000 })
      expect(isWaitingForTestInfra(released)).toBe(false)
      expect((released.tags ?? []).map(tag => tag.name)).not.toContain(TEST_INFRA_WAITING_TAG)
      expect(released.status).toBe('running')
      expect(String(readOn(live, live.repository.branch, '.dsh-tasks-flow/test.json'))).toContain('"command"')
    }, REPOSITORY_TEST_TIMEOUT_MS)

  it('operator sees the workspace in the off mode start its run without a probe hold',
    async () => {
      // Given the same code-carrying project with the infrastructure mode off.
      const live = scenario({ testMode: 'auto', testInfraMode: 'off' })
      open.push(live)
      live.repository.writeFile(live.repository.repo, 'package.json', '{ "name": "widget" }\n')
      live.repository.commitAll(live.repository.repo, 'chore: add the stack marker')

      // When the operator runs the card.
      apply(live, { kind: 'run', taskId: live.cardId })
      await settle()

      // Then the run starts: no probe, no hold, no bootstrap card.
      expect(card(live).status).toBe('running')
      expect(isWaitingForTestInfra(card(live))).toBe(false)
      expect(bootstrapCards(live).length).toBe(0)
    }, REPOSITORY_TEST_TIMEOUT_MS)

  it('operator sees the workspace with no code start its run and ask for no infrastructure',
    async () => {
      // Given the auto mode over a repository the probe reads as carrying no code.
      const live = scenario({ testMode: 'auto', testInfraMode: 'auto' })
      open.push(live)

      // When the operator runs the card.
      apply(live, { kind: 'run', taskId: live.cardId })
      await settle()

      // Then the run starts without a hold and no card was created for it.
      expect(card(live).status).toBe('running')
      expect(isWaitingForTestInfra(card(live))).toBe(false)
      expect(bootstrapCards(live).length).toBe(0)
      // The reason of the pass is visible as data, for the settings surface.
      expect(live.service.testInfraStatus(live.workspaceId).status).toBe('no-code')
    }, REPOSITORY_TEST_TIMEOUT_MS)
})
