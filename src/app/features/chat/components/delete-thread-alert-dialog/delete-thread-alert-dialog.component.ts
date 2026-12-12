import { Component, input, model, output } from '@angular/core';
import {
  LkAlertDialog,
  LkAlertDialogAction,
  LkAlertDialogCancel,
  LkAlertDialogContent,
  LkAlertDialogDescription,
  LkAlertDialogFooter,
  LkAlertDialogHeader,
  LkAlertDialogTitle,
} from '../../../../components/ui/alert-dialog';

export interface DeleteThreadTarget {
  readonly id: string;
  readonly title: string;
}

@Component({
  selector: 'app-delete-thread-alert-dialog',
  imports: [
    LkAlertDialog,
    LkAlertDialogAction,
    LkAlertDialogCancel,
    LkAlertDialogContent,
    LkAlertDialogDescription,
    LkAlertDialogFooter,
    LkAlertDialogHeader,
    LkAlertDialogTitle,
  ],
  template: `
    <lk-alert-dialog [(open)]="open">
      <lk-alert-dialog-content size="sm">
        <lk-alert-dialog-header>
          <lk-alert-dialog-title>Delete chat?</lk-alert-dialog-title>
          <lk-alert-dialog-description>
            This will permanently delete
            <span class="font-medium text-foreground">"{{ thread()?.title ?? 'this chat' }}"</span>
            from your local history. This action cannot be undone.
          </lk-alert-dialog-description>
        </lk-alert-dialog-header>
        <lk-alert-dialog-footer>
          <button lkAlertDialogCancel type="button" (click)="open.set(false)">Cancel</button>
          <button
            lkAlertDialogAction
            type="button"
            variant="destructive"
            (click)="onConfirm()"
          >
            Delete
          </button>
        </lk-alert-dialog-footer>
      </lk-alert-dialog-content>
    </lk-alert-dialog>
  `,
})
export class DeleteThreadAlertDialogComponent {
  readonly open = model<boolean>(false);
  readonly thread = input<DeleteThreadTarget | null>(null);
  readonly confirmDelete = output<string>();

  protected onConfirm(): void {
    const target = this.thread();
    if (!target) return;
    this.confirmDelete.emit(target.id);
    this.open.set(false);
  }
}
