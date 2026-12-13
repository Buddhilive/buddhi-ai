import { TestBed } from '@angular/core/testing';
import { provideRouter } from '@angular/router';
import { describe, expect, it } from 'vitest';
import { HomePageComponent } from './home-page.component';

describe('HomePageComponent', () => {
  it('renders hero launch CTA, local AI, RAG, traceability, and humanizer sections', async () => {
    await TestBed.configureTestingModule({
      imports: [HomePageComponent],
      providers: [provideRouter([])],
    }).compileComponents();

    const fixture = TestBed.createComponent(HomePageComponent);
    fixture.detectChanges();

    const el = fixture.nativeElement as HTMLElement;
    const launchLink = el.querySelector('a[data-testid="open-chat-link"]');
    expect(launchLink?.getAttribute('href')).toBe('/app/chat');
    expect(el.querySelector('app-logo-particles')).toBeTruthy();

    const text = el.textContent ?? '';
    expect(text).toContain('BuddhiAI');
    expect(text).toContain('In-Browser RAG');
    expect(text).toContain('Traceability');
    expect(text).toContain('Humanizer');
    expect(text).toContain('Tech Stack');
  });

  it('renders tech stack logos and labels for all core technologies', async () => {
    await TestBed.configureTestingModule({
      imports: [HomePageComponent],
      providers: [provideRouter([])],
    }).compileComponents();

    const fixture = TestBed.createComponent(HomePageComponent);
    fixture.detectChanges();

    const el = fixture.nativeElement as HTMLElement;
    const section = el.querySelector('#tech-stack');
    expect(section).toBeTruthy();

    const expectedItems = [
      { name: 'Angular', src: '/assets/vendors/angular.png' },
      { name: 'Chrome Built-in AI', src: '/assets/vendors/chrome.png' },
      { name: 'Gemma', src: '/assets/vendors/gemma.png' },
      { name: 'LiteRT LM', src: '/assets/vendors/litert.png' },
      { name: 'PGlite', src: '/assets/vendors/pglite.png' },
    ];

    const images = Array.from(section?.querySelectorAll('img') ?? []).map((img) => ({
      alt: img.getAttribute('alt'),
      src: img.getAttribute('src'),
    }));

    expect(images).toEqual(
      expectedItems.map((item) => ({
        alt: `${item.name} mark`,
        src: item.src,
      })),
    );

    const sectionText = section?.textContent ?? '';
    for (const item of expectedItems) {
      expect(sectionText).toContain(item.name);
    }
  });

  it('toggles color mode and mobile navigation menu', async () => {
    await TestBed.configureTestingModule({
      imports: [HomePageComponent],
      providers: [provideRouter([])],
    }).compileComponents();

    const fixture = TestBed.createComponent(HomePageComponent);
    fixture.detectChanges();

    const component = fixture.componentInstance;
    const initialDark = component.isDark();

    component.toggleColorMode();
    fixture.detectChanges();
    expect(component.isDark()).toBe(!initialDark);

    expect(component.mobileMenuOpen()).toBe(false);
    component.toggleMobileMenu();
    fixture.detectChanges();
    expect(component.mobileMenuOpen()).toBe(true);
    expect((fixture.nativeElement as HTMLElement).querySelector('#mobile-nav-panel')).toBeTruthy();

    component.closeMobileMenu();
    fixture.detectChanges();
    expect(component.mobileMenuOpen()).toBe(false);
  });

  it('renders GitHub link and icon theme switcher in header without Docs or hashtag nav links, and links View Docs in hero', async () => {
    await TestBed.configureTestingModule({
      imports: [HomePageComponent],
      providers: [provideRouter([])],
    }).compileComponents();

    const fixture = TestBed.createComponent(HomePageComponent);
    fixture.detectChanges();

    const root = fixture.nativeElement as HTMLElement;
    const header = root.querySelector('header');
    expect(header).toBeTruthy();

    expect(header?.querySelector('a[href^="#architecture"]')).toBeNull();
    expect(header?.querySelector('a[href^="#rag"]')).toBeNull();
    expect(header?.querySelector('a[href^="#capabilities"]')).toBeNull();
    expect(header?.querySelector('a[href^="#tech-stack"]')).toBeNull();
    expect(header?.querySelector('a[href="https://www.buddhilive.com/docs/"]')).toBeNull();

    const sponsorLink = header?.querySelector(
      'a[href="https://github.com/sponsors/Buddhilive"]',
    ) as HTMLAnchorElement | null;
    expect(sponsorLink).toBeTruthy();
    expect(sponsorLink?.textContent?.trim()).toBe('Sponsor');
    expect(sponsorLink?.getAttribute('target')).toBe('_blank');
    expect(sponsorLink?.getAttribute('rel')).toBe('noopener noreferrer');

    const githubLink = header?.querySelector('a[href="https://github.com/Buddhilive/buddhi-ai"]');
    expect(githubLink).toBeTruthy();
    expect(sponsorLink?.nextElementSibling).toBe(githubLink);
    expect(githubLink?.getAttribute('target')).toBe('_blank');
    expect(githubLink?.getAttribute('rel')).toBe('noopener noreferrer');
    expect(githubLink?.querySelector('svg')).toBeTruthy();

    const themeButton = githubLink?.nextElementSibling as HTMLButtonElement | null;
    expect(themeButton?.tagName).toBe('BUTTON');
    expect(themeButton?.querySelector('svg')).toBeTruthy();
    expect(themeButton?.textContent?.trim()).toBe('');

    const viewDocsLink = root.querySelector('main a[href="https://www.buddhilive.com/docs/"]');
    expect(viewDocsLink).toBeTruthy();
    expect(viewDocsLink?.textContent?.trim()).toBe('View Docs');
    expect(viewDocsLink?.getAttribute('target')).toBe('_blank');
    expect(viewDocsLink?.getAttribute('rel')).toBe('noopener noreferrer');
  });

  it('replaces footer navigation with Powered by notice, currentYear, and BuddhiAI link', async () => {
    await TestBed.configureTestingModule({
      imports: [HomePageComponent],
      providers: [provideRouter([])],
    }).compileComponents();

    const fixture = TestBed.createComponent(HomePageComponent);
    fixture.detectChanges();

    const root = fixture.nativeElement as HTMLElement;
    const footer = root.querySelector('footer');
    expect(footer).toBeTruthy();
    expect(footer?.querySelector('nav')).toBeNull();

    const currentYear = String(new Date().getFullYear());
    expect(footer?.textContent).toContain(currentYear);
    expect(footer?.textContent).toContain('Powered by');

    const poweredByLink = footer?.querySelector('a[href="https://www.buddhilive.com"]');
    expect(poweredByLink).toBeTruthy();
    expect(poweredByLink?.textContent?.trim()).toBe('BuddhiAI');
    expect(poweredByLink?.getAttribute('target')).toBe('_blank');
    expect(poweredByLink?.getAttribute('rel')).toBe('noopener noreferrer');
  });

  it('renders a dedicated sponsorship section at the bottom of main', async () => {
    await TestBed.configureTestingModule({
      imports: [HomePageComponent],
      providers: [provideRouter([])],
    }).compileComponents();

    const fixture = TestBed.createComponent(HomePageComponent);
    fixture.detectChanges();

    const root = fixture.nativeElement as HTMLElement;
    const sponsorSection = root.querySelector('main section#sponsor');
    expect(sponsorSection).toBeTruthy();
    expect(sponsorSection?.textContent).toContain('Help keep BuddhiAI free and browser-local.');

    const sponsorLink = sponsorSection?.querySelector(
      'a[href="https://github.com/sponsors/Buddhilive"]',
    );
    expect(sponsorLink).toBeTruthy();
    expect(sponsorLink?.textContent?.trim()).toBe('Sponsor on GitHub');
    expect(sponsorLink?.getAttribute('target')).toBe('_blank');
    expect(sponsorLink?.getAttribute('rel')).toBe('noopener noreferrer');
  });
});
