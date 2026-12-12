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
});
