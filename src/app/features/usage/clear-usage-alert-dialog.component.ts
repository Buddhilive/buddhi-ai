import { Component, model, output } from '@angular/core';
import {
  LkAlertDialog,
  LkAlertDialogAction,
  LkAlertDialogCancel,
  LkAlertDialogContent,
  LkAlertDialogDescription,
  LkAlertDialogFooter,
  LkAlertDialogHeader,
  LkAlertDialogTitle,
} from '../../components/ui/alert-dialog';

@Component({
  selector: 'app-clear-usage-alert-dialog',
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
          <lk-alert-dialog-title>Clear all usage data?</lk-alert-dialog-title>
          <lk-alert-dialog-description>
            This will permanently delete all recorded model usage metrics, token counts, and
            latency history from local storage. Your chat conversations will not be affected.
          </lk-alert-dialog-description>
        </lk-alert-dialog-header>
        <lk-alert-dialog-footer>
          <button
            lkAlertDialogCancel
            type="button"
            data-testid="cancel-clear-usage-btn"
            (click)="open.set(false)"
          >
            Cancel
          </button>
          <button
            lkAlertDialogAction
            type="button"
            variant="destructive"
            data-testid="confirm-clear-usage-btn"
            (click)="onConfirm()"
          >
            Clear Data
          </button>
        </lk-alert-dialog-footer>
      </lk-alert-dialog-content>
    </lk-alert-dialog>
  `,
})
export class ClearUsageAlertDialogComponent {
  readonly open = model<boolean>(false);
  readonly confirmClear = output<void>();

  protected onConfirm(): void {
    this.confirmClear.emit();
    this.open.set(false);
  }
}
