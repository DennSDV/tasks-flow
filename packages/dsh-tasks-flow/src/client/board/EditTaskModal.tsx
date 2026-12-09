/**
 * Edit-task modal: title + description + the prompt the next execution will
 * send, pre-filled from the task. Shown only for tasks that have never
 * started executing (the detail view gates on canEditTaskContent); the Host
 * still re-checks at submit, so a task that started running while the modal
 * was open fails closed and the error surfaces here.
 */
import { useState } from 'react'
import type { BoardController } from '../../core/controller.ts'
import { collectKnownTags, type TaskRecord, type TaskTag, type TagInheritanceMode } from '../../core/tasks.ts'
import { carriesRunPrompt, taskTypeOf } from '../../core/task-type.ts'
import { t } from '../locales.ts'
import { ModalShell, TaskContentFields, TaskTagFields, cleanTags } from './TaskForm.tsx'
import { AttachmentField, type AttachmentSelection } from './AttachmentField.tsx'
import { dedupeAttachments, type TaskAttachment } from '../../core/attachment.ts'
import type { OverlayPhase } from './overlay.tsx'
import css from '../board.module.css'

/** Edit-task form overlay. */
export function EditTaskModal({ controller, task, onClose, phase }: { controller: BoardController; task: TaskRecord; onClose: () => void; phase?: OverlayPhase }) {
  const [title, setTitle] = useState(task.title)
  const [description, setDescription] = useState(task.description)
  const [prompt, setPrompt] = useState(task.prompt)
  // Whether the card carries a run prompt. A feature is a container: it is not
  // run on its own, it only runs the tasks inside it, so it has no run prompt
  // and the field is neither shown nor saved for it.
  const hasRunPrompt = carriesRunPrompt(taskTypeOf(task))
  // What a correct outcome looks like; the Host hands it to the running model.
  const [expectedResult, setExpectedResult] = useState(task.expectedResult ?? '')
  // Whether the run of this card is asked to write down what it produced. A
  // card that never carried the request asked for nothing, so it opens off.
  const [reportResults, setReportResults] = useState(task.reportResults === true)
  const [tags, setTags] = useState<TaskTag[]>(task.tags ?? [])
  // Which of this card's labels its subtasks inherit. A card that declared no
  // mode hands nothing down, and the form says so.
  const [tagInheritance, setTagInheritance] = useState<TagInheritanceMode>(task.tagInheritance ?? 'none')
  // The card's attachments: the stored ones the user kept, plus the files
  // staged locally. A staged file is uploaded when the card is SAVED.
  const [attachments, setAttachments] = useState<AttachmentSelection>({
    persisted: task.attachments ?? [],
    staged: [],
  })
  const [attachmentError, setAttachmentError] = useState<string | undefined>(undefined)
  const [error, setError] = useState<string | undefined>(undefined)
  const [pending, setPending] = useState(false)

  const submit = async (): Promise<void> => {
    if (title.trim() === '') {
      setError(t('new.required'))
      return
    }
    setPending(true)
    // The Host confirms the mutation (and its fail-closed checks); only a
    // confirmed save closes the modal.
    // Labels ride the same patch as the content fields. A task that never
    // carried one is not sent a clearing null: the wire stays minimal, and the
    // no-tags path keeps producing exactly the patch it produced before.
    const tagList = cleanTags(tags)
    // The staged files are uploaded when the card is saved, never when they
    // are picked: an abandoned edit leaves no stored object behind.
    const uploaded: TaskAttachment[] = []
    for (const staged of attachments.staged) {
      setAttachments(current => markStaged(current, staged.id, { pending: true, error: undefined }))
      try {
        const attachment = await controller.uploadAttachment(staged.file, staged.kind)
        if (attachment === undefined) throw new Error(t('new.attachments.unavailable'))
        uploaded.push(attachment)
      } catch (uploadError) {
        const message = uploadError instanceof Error ? uploadError.message : String(uploadError)
        setAttachments(current => markStaged(current, staged.id, { pending: false, error: message }))
        setPending(false)
        setError(message)
        return
      }
    }
    const carried = dedupeAttachments([...attachments.persisted, ...uploaded])
    // The attachments ride the patch ONLY when the resulting ordered set
    // differs from the card's current one: a title-only edit must not make
    // the Host re-read and re-verify the stored objects, and it must still
    // work in a deployment whose attachment storage is unavailable.
    const current = task.attachments ?? []
    const unchanged = current.length === carried.length
      && current.every((attachment, index) => attachment.attachmentId === carried[index]?.attachmentId)
    const patch = {
      title,
      description,
      // The run prompt rides the patch only for the kinds that carry one: a
      // feature is not run on its own, so its patch never names the field.
      ...(hasRunPrompt ? { prompt } : {}),
      // The expectation rides the patch only when it changed: a blank text
      // clears the field (the card then states no expectation at all), and an
      // untouched card sends nothing, so its patch stays what it always was.
      ...(expectedResult.trim() === (task.expectedResult ?? '').trim()
        ? {}
        : { expectedResult }),
      // The report request rides the patch only when it changed: a card whose
      // switch was not touched sends nothing, so its patch stays what it
      // always was, and a card that asked for a report can have that request
      // taken back explicitly.
      ...(reportResults === (task.reportResults === true)
        ? {}
        : { reportResults }),
      ...(tagList.length > 0 ? { tags: tagList } : (task.tags === undefined ? {} : { tags: null })),
      // The mode rides the patch only when it changed: a card that never
      // declared one sends nothing, so its patch stays what it always was.
      // The value is the CHOSEN mode, never a clearing null: a card that
      // declares no mode yet still has to be able to declare one, and a
      // null here would clear the mode instead of setting it - which left
      // the switch showing "inherit nothing" no matter what was picked.
      ...(tagInheritance === (task.tagInheritance ?? 'none')
        ? {}
        : { tagInheritance }),
      // An array REPLACES the stored set; an explicit null clears it. A card
      // whose set did not change sends nothing at all.
      ...(unchanged
        ? {}
        : (carried.length > 0 ? { attachments: carried } : { attachments: null })),
    }
    if (await controller.updateTask(task.id, patch)) {
      onClose()
      return
    }
    setPending(false)
    setError(controller.getSnapshot().transportError ?? t('new.required'))
  }

  return (
    <ModalShell
      ariaLabel={t('edit.title')}
      title={t('edit.title')}
      error={error}
      pending={pending}
      submitLabel={t('edit.save')}
      onSubmit={() => { void submit() }}
      onClose={onClose}
      phase={phase}
    >
      <TaskContentFields
        title={title}
        description={description}
        prompt={prompt}
        showPrompt={hasRunPrompt}
        expectedResult={expectedResult}
        reportResults={reportResults}
        onTitleChange={value => { setTitle(value); setError(undefined) }}
        onDescriptionChange={setDescription}
        onPromptChange={setPrompt}
        onExpectedResultChange={setExpectedResult}
        onReportResultsChange={setReportResults}
      />

      <TaskTagFields
        tags={tags}
        knownTags={collectKnownTags(controller.getSnapshot().tasks)}
        inheritance={tagInheritance}
        onInheritanceChange={setTagInheritance}
        onChange={setTags}
      />

      <AttachmentField
        selection={attachments}
        onChange={setAttachments}
        limits={controller.getSnapshot().host?.attachmentLimits}
        // Attachments freeze at the first run (they are not snapshotted on
        // the execution record); an executed card edits its content only.
        disabled={pending || task.executions.length > 0}
        lockedHint={task.executions.length > 0 ? t('edit.attachmentsLocked') : undefined}
        onError={message => { setAttachmentError(message) }}
      />
      {attachmentError !== undefined && <p className={css.formError}>{attachmentError}</p>}
    </ModalShell>
  )
}

/**
 * Mark one staged attachment row: the upload state and the failure reason.
 */
function markStaged(
  selection: AttachmentSelection,
  id: string,
  patch: { pending?: boolean; error?: string },
): AttachmentSelection {
  return {
    ...selection,
    staged: selection.staged.map(staged => staged.id === id ? { ...staged, ...patch } : staged),
  }
}

/** Edit-tags modal: edit labels only, shown for tasks after first execution. */
export function EditTagsModal({ controller, task, onClose, phase }: { controller: BoardController; task: TaskRecord; onClose: () => void; phase?: OverlayPhase }) {
  const [tags, setTags] = useState<TaskTag[]>(task.tags ?? [])
  // The inheritance mode travels with the labels: a card that already ran may
  // still hand its labels down to its subtasks.
  const [tagInheritance, setTagInheritance] = useState<TagInheritanceMode>(task.tagInheritance ?? 'none')
  const [error, setError] = useState<string | undefined>(undefined)
  const [pending, setPending] = useState(false)

  const submit = async (): Promise<void> => {
    setPending(true)
    const tagList = cleanTags(tags)
    const patch = {
      tags: tagList.length > 0 ? tagList : null,
      // The chosen mode travels as itself: a card that declares no mode yet
      // still has to be able to declare one, so the value is never a
      // clearing null (which would erase the mode the user just picked).
      ...(tagInheritance === (task.tagInheritance ?? 'none')
        ? {}
        : { tagInheritance }),
    }
    if (await controller.updateTask(task.id, patch)) {
      onClose()
      return
    }
    setPending(false)
    setError(controller.getSnapshot().transportError ?? t('new.required'))
  }

  return (
    <ModalShell
      ariaLabel={t('detail.editTags')}
      title={t('detail.editTags')}
      error={error}
      pending={pending}
      submitLabel={t('edit.save')}
      onSubmit={() => { void submit() }}
      onClose={onClose}
      phase={phase}
    >
      <TaskTagFields
        tags={tags}
        knownTags={collectKnownTags(controller.getSnapshot().tasks)}
        inheritance={tagInheritance}
        onInheritanceChange={setTagInheritance}
        onChange={setTags}
      />
    </ModalShell>
  )
}
