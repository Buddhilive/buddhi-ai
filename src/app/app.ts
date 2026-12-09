import { Component, signal } from '@angular/core';
import { RouterOutlet } from '@angular/router';
import { LkToaster } from './components/ui/sonner';

@Component({
  imports: [RouterOutlet, LkToaster],
  selector: 'app-root',
  styleUrl: './app.css',
  templateUrl: './app.html',
})
export class App {
  protected readonly title = signal('BuddhiAI');
}
