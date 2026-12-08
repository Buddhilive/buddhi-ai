import { Component, computed, effect, input, model, output, signal } from '@angular/core';
import { LkButton } from '../../../../components/ui/button';
import {
  LkDialog,
  LkDialogContent,
  LkDialogDescription,
  LkDialogFooter,
  LkDialogHeader,
  LkDialogTitle,
} from '../../../../components/ui/dialog';
import { LkInput } from '../../../../components/ui/input';
import { LkLabel } from '../../../../components/ui/label';

export interface RenameThreadTarget {
  readonly id: string;
  readonly title: string;
}

@Component({
  selector: 'app-rename-thread-dialog',
  imports: [
    LkButton,
    LkDialog,
    LkDialogContent,
    LkDialogDescription,
    LkDialogFooter,
    LkDialogHeader,
    LkDialogTitle,
    LkInput,
    LkLabel,
  ],
  template: `
    <lk-dialog [(open)]="open">
      <lk-dialog-content class="sm:max-w-md">
        <lk-dialog-header>
          <lk-dialog-title>Rename chat</lk-dialog-title>
          <lk-dialog-description>Enter a new name for this conversation.</lk-dialog-description>
        </lk-dialog-header>

        <form class="grid gap-3 py-2" (submit)="onSubmit($event)">
          <div class="grid gap-2">
            <label lkLabel for="rename-chat-title">Chat name</label>
            <input
              lkInput
              id="rename-chat-title"
              type="text"
              maxlength="120"
              [value]="draftTitle()"
              (input)="onInput($event)"
              placeholder="Enter chat name"
              autofocus
            />
          </div>

          <lk-dialog-footer>
            <button lkButton type="button" variant="outline" (click)="open.set(false)">
              Cancel
            </button>
            <button lkButton type="submit" [disabled]="!canSubmit()">Save</button>
          </lk-dialog-footer>
        </form>
      </lk-dialog-content>
    </lk-dialog>
  `,
})
export class RenameThreadDialogComponent {
  readonly open = model<boolean>(false);
  readonly thread = input<RenameThreadTarget | null>(null);
  readonly confirmRename = output<{ id: string; title: string }>();

  protected readonly draftTitle = signal<string>('');
  protected readonly canSubmit = computed(() => this.draftTitle().trim().length > 0);

  constructor() {
    effect(() => {
      const target = this.thread();
      const isOpen = this.open();
      if (isOpen && target) {
        this.draftTitle.set(target.title);
      }
    });
  }

  protected onInput(event: Event): void {
    const value = (event.target as HTMLInputElement).value;
    this.draftTitle.set(value);
  }

  protected onSubmit(event: Event): void {
    event.preventDefault();
    const target = this.thread();
    const trimmed = this.draftTitle().trim();
    if (!target || !trimmed) return;
    this.confirmRename.emit({ id: target.id, title: trimmed });
    this.open.set(false);
  }
}
