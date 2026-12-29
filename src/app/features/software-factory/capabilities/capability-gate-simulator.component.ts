import { Component, effect, input, output, signal } from '@angular/core';
import { LucidePlay, LucideX } from '@lucide/angular';
import { LkBadge } from '../../../components/ui/badge';
import { LkButton } from '../../../components/ui/button';
import { LkIcon } from '../../../components/ui/icon/icon';
import { LkInput } from '../../../components/ui/input';
import type {
  FactoryCapabilityHydrationResult,
  FactoryGateContext,
  FactoryPhase,
  FactoryRole,
} from '../../../services/software-factory/factory.types';

export interface GateSimulationRequest {
  readonly query: string;
  readonly context: FactoryGateContext;
  readonly tokenBudget: number;
}

@Component({
  selector: 'app-capability-gate-simulator',
  imports: [LkBadge, LkButton, LkIcon, LkInput],
  host: {
    class: 'block border-b border-border bg-muted/30 px-4 py-3 text-xs',
  },
  template: `
    <div class="flex flex-wrap items-end gap-3">
      <div class="min-w-[180px] flex-1 space-y-1">
        <label class="text-[11px] font-medium text-muted-foreground" for="sim-query">Query</label>
        <input
          lkInput
          id="sim-query"
          class="h-8 text-xs"
          placeholder="e.g. nextjs route handler pglite"
          [value]="query()"
          (input)="query.set($any($event.target).value)"
        />
      </div>

      <div class="space-y-1">
        <label class="text-[11px] font-medium text-muted-foreground" for="sim-phase">Phase</label>
        <select
          id="sim-phase"
          class="h-8 rounded-md border border-input bg-background px-2 text-xs"
          [value]="phase()"
          (change)="phase.set($any($event.target).value)"
        >
          <option value="requirements">requirements</option>
          <option value="architecture">architecture</option>
          <option value="coding">coding</option>
          <option value="verification">verification</option>
          <option value="documentation">documentation</option>
        </select>
      </div>

      <div class="space-y-1">
        <label class="text-[11px] font-medium text-muted-foreground" for="sim-role">Role</label>
        <select
          id="sim-role"
          class="h-8 rounded-md border border-input bg-background px-2 text-xs disabled:opacity-60"
          [disabled]="lockedRole() !== null"
          [value]="role()"
          (change)="role.set($any($event.target).value)"
        >
          <option value="business_analyst">business_analyst</option>
          <option value="product_manager">product_manager</option>
          <option value="architect">architect</option>
          <option value="engineer">engineer</option>
          <option value="qa_engineer">qa_engineer</option>
        </select>
      </div>

      <div class="w-24 space-y-1">
        <label class="text-[11px] font-medium text-muted-foreground" for="sim-budget">Budget</label>
        <input
          lkInput
          id="sim-budget"
          type="number"
          min="100"
          max="4000"
          step="100"
          class="h-8 text-xs"
          [value]="tokenBudget()"
          (input)="tokenBudget.set(+$any($event.target).value || 1200)"
        />
      </div>

      <div class="flex items-center gap-1.5">
        <button lkButton type="button" size="sm" class="h-8 gap-1.5" (click)="onRun()">
          <lk-icon [icon]="PlayIcon" size="xs" />
          <span>Simulate Gate</span>
        </button>
        @if (result()) {
          <button lkButton type="button" variant="ghost" size="sm" class="h-8" (click)="cleared.emit()">
            <lk-icon [icon]="ClearIcon" size="xs" />
          </button>
        }
      </div>
    </div>

    @if (result(); as res) {
      <div class="mt-2.5 flex flex-wrap items-center gap-2 text-[11px]">
        <span lkBadge variant="default">
          Selected: {{ res.nodes.length }} ({{ res.totalTokens }} / {{ res.tokenBudget }} tokens)
        </span>
        <span lkBadge variant="secondary">
          Pruned (precondition/disabled): {{ res.prunedByPrecondition.length }}
        </span>
        <span lkBadge variant="outline">
          Pruned (budget): {{ res.prunedByBudget.length }}
        </span>
        <span class="text-muted-foreground">{{ res.durationMs }} ms</span>
      </div>
    }
  `,
})
export class CapabilityGateSimulatorComponent {
  readonly result = input<FactoryCapabilityHydrationResult | null>(null);
  readonly lockedRole = input<FactoryRole | null>(null);
  readonly simulateRequested = output<GateSimulationRequest>();
  readonly cleared = output<void>();

  protected readonly PlayIcon = LucidePlay;
  protected readonly ClearIcon = LucideX;

  protected readonly query = signal('nextjs app router route handler');
  protected readonly phase = signal<FactoryPhase>('coding');
  protected readonly role = signal<FactoryRole>('engineer');
  protected readonly tokenBudget = signal(1200);

  constructor() {
    effect(() => {
      const locked = this.lockedRole();
      if (!locked) return;
      this.role.set(locked);
      if (locked === 'business_analyst' || locked === 'product_manager') {
        this.phase.set('requirements');
        this.tokenBudget.set(700);
      } else if (locked === 'architect') {
        this.phase.set('architecture');
        this.tokenBudget.set(1200);
      } else if (locked === 'qa_engineer') {
        this.phase.set('verification');
        this.tokenBudget.set(1200);
      } else {
        this.phase.set('coding');
        this.tokenBudget.set(1200);
      }
    });
  }

  protected onRun(): void {
    this.simulateRequested.emit({
      query: this.query(),
      tokenBudget: this.tokenBudget(),
      context: {
        phase: this.phase(),
        role: this.role(),
        language: 'typescript',
        compute_mode: 'webcontainer',
        flags: [],
      },
    });
  }
}
