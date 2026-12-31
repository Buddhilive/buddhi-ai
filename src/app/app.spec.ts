import { TestBed } from '@angular/core/testing';
import { provideRouter, Router } from '@angular/router';
import { App } from './app';
import { routes } from './app.routes';

describe('App', () => {
  beforeEach(async () => {
    await TestBed.configureTestingModule({
      imports: [App],
      providers: [provideRouter(routes)],
    }).compileComponents();
  });

  it('should create the app', () => {
    const fixture = TestBed.createComponent(App);
    const app = fixture.componentInstance;
    expect(app).toBeTruthy();
  });

  it('should render the dummy home page on the root route with a link to /app/chat', async () => {
    const router = TestBed.inject(Router);
    const fixture = TestBed.createComponent(App);
    await router.navigateByUrl('/');
    fixture.detectChanges();
    await fixture.whenStable();

    const compiled = fixture.nativeElement as HTMLElement;
    expect(compiled.querySelector('app-home-page')).toBeTruthy();
    const openChatLink = compiled.querySelector('a[data-testid="open-chat-link"]');
    expect(openChatLink?.getAttribute('href')).toBe('/app/chat');
  });

  it('should render the chat shell on /app/chat and redirect /app to /app/chat', async () => {
    const router = TestBed.inject(Router);
    const fixture = TestBed.createComponent(App);
    await router.navigateByUrl('/app');
    fixture.detectChanges();
    await fixture.whenStable();

    expect(router.url).toBe('/app/chat');
    const compiled = fixture.nativeElement as HTMLElement;
    expect(compiled.querySelector('app-chat-shell')).toBeTruthy();
    expect(compiled.querySelector('app-chat-workspace')).toBeTruthy();

    const headerLogo = compiled.querySelector(
      'lk-sidebar-header img[src="/assets/logo/logo-small.png"]',
    );
    expect(headerLogo).toBeTruthy();
    const homeBrandLink = compiled.querySelector('lk-sidebar-header a[href="/"]');
    expect(homeBrandLink).toBeTruthy();
    expect(compiled.querySelector('lk-sidebar-header')?.textContent).toContain('BuddhiAI');
    expect(compiled.querySelector('lk-sidebar-header')?.textContent).toContain('Web AI Platform');
  });

  it('has no Lab, Classroom, or Factory routes and wildcard-old URLs away from chat', async () => {
    const appRoute = routes.find((route) => route.path === 'app');
    const children = appRoute?.children ?? [];
    expect(children.some((route) => /^(lab|classroom|factory)(\/|$)/.test(route.path ?? ''))).toBe(
      false,
    );

    const router = TestBed.inject(Router);
    for (const url of ['/app/lab', '/app/classroom/legacy', '/app/factory/project/legacy']) {
      await router.navigateByUrl(url);
      expect(router.url).toBe('/');
      expect(router.url).not.toBe('/app/chat');
    }
  });
});
