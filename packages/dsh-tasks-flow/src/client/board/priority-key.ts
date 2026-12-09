import type { TaskPriority } from '../../core/tasks.ts'
import type { TasksFlowKey } from '../locales.ts'

/** Task priority → locale key (the detail caption's priority control). */
export const PRIORITY_KEY: Record<TaskPriority, TasksFlowKey> = {
  critical: 'priority.critical',
  high: 'priority.high',
  medium: 'priority.medium',
  low: 'priority.low',
  background: 'priority.background',
}
