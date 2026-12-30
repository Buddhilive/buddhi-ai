import { TestBed } from '@angular/core/testing';
import { provideRouter, Router } from '@angular/router';
import { describe, expect, it } from 'vitest';
import { routes } from '../../../../app.routes';
import { LkSidebarService } from '../../../../services/sidebar.service';
import type { ChatThread } from '../../chat.models';
import { ChatSidebarComponent } from './chat-sidebar.component';

function makeThreads(count: number): ChatThread[] {
  return Array.from({ length: count }, (_, idx) => ({
    id: `chat-${idx + 1}`,
    title: `Conversation ${idx + 1}`,
    updatedAt: 'Just now',
    modelId: '',
    messages: [],
  }));
}

describe('ChatSidebarComponent', () => {
  beforeEach(async () => {
    await TestBed.configureTestingModule({
      imports: [ChatSidebarComponent],
      providers: [LkSidebarService, provideRouter(routes)],
    }).compileComponents();
  });

  it('caps visible recent chats to 12 and hides View more when total <= 12', () => {
    const fixture = TestBed.createComponent(ChatSidebarComponent);
    fixture.componentRef.setInput('threads', makeThreads(12));
    fixture.componentRef.setInput('totalThreadCount', 12);
    fixture.detectChanges();

    const el = fixture.nativeElement as HTMLElement;
    expect(el.textContent).toContain('Conversation 12');
    expect(el.textContent).not.toContain('View more');
  });

  it('shows View more linking to /app/history when totalThreadCount exceeds 12', () => {
    const fixture = TestBed.createComponent(ChatSidebarComponent);
    fixture.componentRef.setInput('threads', makeThreads(14));
    fixture.componentRef.setInput('totalThreadCount', 14);
    fixture.detectChanges();

    const el = fixture.nativeElement as HTMLElement;
    expect(el.textContent).toContain('Conversation 12');
    expect(el.textContent).not.toContain('Conversation 13');
    const viewMoreLink = el.querySelector('a[href="/app/history"]');
    expect(viewMoreLink).toBeTruthy();
    expect(viewMoreLink?.textContent).toContain('View more');
  });

  it('marks user popup menu items active only when their route is active', async () => {
    const router = TestBed.inject(Router);
    await router.navigateByUrl('/app/chat');

    const fixture = TestBed.createComponent(ChatSidebarComponent);
    fixture.componentRef.setInput('threads', makeThreads(2));
    fixture.detectChanges();

    const el = fixture.nativeElement as HTMLElement;
    const footerTrigger = el.querySelector('lk-sidebar-footer button') as HTMLButtonElement;
    expect(footerTrigger).toBeTruthy();
    footerTrigger.click();
    fixture.detectChanges();
    await fixture.whenStable();

    const getLinks = () => ({
      systemInfo: document.querySelector('[data-testid="sidebar-system-info-link"]') as HTMLElement,
      usage: document.querySelector('[data-testid="sidebar-usage-link"]') as HTMLElement,
      settings: document.querySelector('[data-testid="sidebar-settings-link"]') as HTMLElement,
      backup: document.querySelector('[data-testid="sidebar-backup-link"]') as HTMLElement,
    });

    let links = getLinks();
    expect(links.systemInfo.getAttribute('aria-current')).toBeNull();
    expect(links.systemInfo.classList.contains('bg-accent')).toBe(false);
    expect(links.usage.getAttribute('aria-current')).toBeNull();
    expect(links.settings.getAttribute('aria-current')).toBeNull();
    expect(links.backup.getAttribute('aria-current')).toBeNull();

    await router.navigateByUrl('/app/usage');
    fixture.detectChanges();
    await fixture.whenStable();

    links = getLinks();
    expect(links.systemInfo.getAttribute('aria-current')).toBeNull();
    expect(links.systemInfo.classList.contains('bg-accent')).toBe(false);
    expect(links.usage.getAttribute('aria-current')).toBe('page');
    expect(links.usage.classList.contains('bg-accent')).toBe(true);
  });

  it('hides Classroom and Software Factory and orders Images, Gallery, Customizations', () => {
    const fixture = TestBed.createComponent(ChatSidebarComponent);
    fixture.componentRef.setInput('threads', makeThreads(1));
    fixture.detectChanges();

    const el = fixture.nativeElement as HTMLElement;
    expect(el.querySelector('[data-testid="sidebar-classroom-item"]')).toBeNull();
    expect(el.querySelector('[data-testid="sidebar-factory-item"]')).toBeNull();
    expect(el.querySelector('a[href="/app/classroom"]')).toBeNull();
    expect(el.querySelector('a[href="/app/factory"]')).toBeNull();

    const navLinks = Array.from(el.querySelectorAll('lk-sidebar-content a[href]')).map((a) =>
      a.getAttribute('href'),
    );
    const imagesIdx = navLinks.indexOf('/app/images');
    const galleryIdx = navLinks.indexOf('/app/gallery');
    const customizationsIdx = navLinks.indexOf('/app/customizations');

    expect(imagesIdx).toBeGreaterThan(-1);
    expect(galleryIdx).toBe(imagesIdx + 1);
    expect(customizationsIdx).toBe(galleryIdx + 1);
  });
});
