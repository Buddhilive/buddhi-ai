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
} from '../../components/ui/alert-dialog';

@Component({
  selector: 'app-replace-restore-alert-dialog',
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
          <lk-alert-dialog-title>Replace existing local data?</lk-alert-dialog-title>
          <lk-alert-dialog-description>
            Replace mode will clear your existing data in
            <strong>{{ categoryLabels().join(', ') }}</strong> before importing the backup. Your
            Hugging Face token (<code>HF_TOKEN</code>) will not be affected.
          </lk-alert-dialog-description>
        </lk-alert-dialog-header>
        <lk-alert-dialog-footer>
          <button
            lkAlertDialogCancel
            type="button"
            data-testid="cancel-replace-backup-btn"
            (click)="open.set(false)"
          >
            Cancel
          </button>
          <button
            lkAlertDialogAction
            type="button"
            variant="destructive"
            data-testid="confirm-replace-backup-btn"
            (click)="onConfirm()"
          >
            Replace &amp; Restore
          </button>
        </lk-alert-dialog-footer>
      </lk-alert-dialog-content>
    </lk-alert-dialog>
  `,
})
export class ReplaceRestoreAlertDialogComponent {
  readonly open = model<boolean>(false);
  readonly categoryLabels = input<readonly string[]>([]);
  readonly confirmReplace = output<void>();

  protected onConfirm(): void {
    this.confirmReplace.emit();
    this.open.set(false);
  }
}
