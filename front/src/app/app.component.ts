import { Component, AfterViewInit, ElementRef, Renderer2, OnInit, HostListener } from '@angular/core';
import { NavigationEnd, Router } from '@angular/router';
import { AccessibilityService } from './accessibility.service';
import { HttpClient, HttpHeaders } from '@angular/common/http';
import { firstValueFrom } from 'rxjs';
import { environment } from '../environments/environment';
import { ToastService, Toast } from './toast.service';
import { ExecutionPollingService } from './execution-polling.service';

@Component({
  selector: 'app-root',
  templateUrl: './app.component.html',
  styleUrls: ['./app.component.css']
})
export class AppComponent implements AfterViewInit, OnInit {
  title = 'quco - Quantum Code Generation';

  menuAbierto = false;
  mostrarInicio = true;

  ngOnInit(): void {
    localStorage.removeItem('userEmail');
    localStorage.removeItem('email');

    const savedTheme = localStorage.getItem('theme');
    if (savedTheme) {
      this.darkMode = savedTheme === 'dark';
    }
    this.loadSettings();
    this.checkTokenValidity();
  }

  constructor(private router: Router, private el: ElementRef, public accessibility: AccessibilityService, private renderer: Renderer2, private http: HttpClient, public toastService: ToastService, private executionPollingService: ExecutionPollingService) {
    this.router.events.subscribe(event => {
      if (event instanceof NavigationEnd) {
        // this.mostrarInicio = this.router.url === '/quco';
        this.mostrarInicio = this.router.url === '/home';
      }
    });
  }

  removeToast(toast: Toast): void {
    this.toastService.removeToast(toast.id);
  }

  openExecutionDetailsFromToast(toast: Toast): void {
    if (toast.executionId) {
      this.router.navigate(['/execution-history'], { queryParams: { selectedId: toast.executionId } });
    }
    this.removeToast(toast);
  }

  ngAfterViewInit() {
    const observer = new IntersectionObserver((entries) => {
      entries.forEach(entry => {
        if (entry.isIntersecting) {
          entry.target.classList.add('show');
        }
      });
    }, {
      threshold: 0.2 // Aparece cuando el 20% del elemento es visible
    });

    const hiddenElements = this.el.nativeElement.querySelectorAll('.fade-in');
    hiddenElements.forEach((el: any) => observer.observe(el));
  }

  onActivate() {
    this.mostrarInicio = false;
  }

  toggleMenu() {
    this.menuAbierto = !this.menuAbierto;
  }

  goToHome() {
    // window.location.href = '/quco';
    window.location.href = '/home';
  }

  navigateAndReload(route: string) {
    if (this.router.url === '/' + route) {
      this.router.navigateByUrl('/', { skipLocationChange: true }).then(() => {
        this.router.navigate([route]);
        this.navigateAndReload(route);
      });
    } else {
      this.router.navigate([route]);
    }
  }

  showAccessibility = false;
  showAboutUsModal = false;
  darkMode = false;
  highContrast = false;
  userBgColor = '';
  isUserDropdownOpen = false;

  toggleUserDropdown() {
    this.isUserDropdownOpen = !this.isUserDropdownOpen;
  }

  closeUserDropdown() {
    setTimeout(() => {
      this.isUserDropdownOpen = false;
    }, 0);
  }

  @HostListener('document:click', ['$event'])
  onClickOutside(event: MouseEvent) {
    const clickedInside = this.el.nativeElement.querySelector('.user')?.contains(event.target);
    if (!clickedInside) {
      this.isUserDropdownOpen = false;
    }
  }

  toggleDarkMode() {
    this.darkMode = !this.darkMode;
    if (this.darkMode) {
      localStorage.setItem('theme', 'dark');
    } else {
      localStorage.setItem('theme', 'light');
    }

    this.saveSettings();
  }


  toggleAccessibilityPanel() {
    this.showAccessibility = !this.showAccessibility;
  }

  closeAccessibilityPanel() {
    this.showAccessibility = false;
  }

  private saveSettings() {
    const settings = {
      bgColor: this.bgColor,
      containerColor: this.containerColor,
      sidebarColor: this.sidebarColor,
      grayscale: this.grayscale,
      zoomLevel: this.zoomLevel,
      darkMode: this.darkMode
    };
    localStorage.setItem('settings', JSON.stringify(settings));
  }

  private loadSettings() {
    const data = localStorage.getItem('settings');
    if (data) {
      const settings = JSON.parse(data);

      this.bgColor = settings.bgColor || this.bgColor;
      this.containerColor = settings.containerColor || this.containerColor;
      this.sidebarColor = settings.sidebarColor || this.sidebarColor;
      this.grayscale = settings.grayscale || false;
      this.zoomLevel = settings.zoomLevel || 1;
      this.darkMode = settings.darkMode || false;

      this.renderer.setStyle(document.body, 'background-color', this.bgColor);

      document.querySelectorAll('.content').forEach(el => {
        (el as HTMLElement).style.backgroundColor = this.containerColor;
      });

      document.querySelectorAll('.sidebar').forEach(el => {
        (el as HTMLElement).style.backgroundColor = this.sidebarColor;
      });

      if (this.grayscale) {
        this.renderer.setStyle(document.body, 'filter', 'grayscale(100%) brightness(90%)');
      }

      this.updateZoom();
    }
  }

  bgColor = '#ffffff';
  containerColor = '#f5f5f5';
  sidebarColor = '#1e1e1e';

  grayscale = false;

  private ensurePastel(hex: string): string {
    const c = hex.substring(1);
    const rgb = parseInt(c, 16);
    let r = (rgb >> 16) & 0xff;
    let g = (rgb >> 8) & 0xff;
    let b = rgb & 0xff;

    r = Math.max(150, r);
    g = Math.max(150, g);
    b = Math.max(150, b);

    return `rgb(${r}, ${g}, ${b})`;
  }

  setPastelBgColor(event: any) {
    const color = this.ensurePastel(event.target.value);
    this.bgColor = color;
    this.renderer.setStyle(document.body, 'background-color', color);
    this.saveSettings();
  }

  setPastelContainerColor(event: any) {
    const color = this.ensurePastel(event.target.value);
    this.containerColor = color;
    document.querySelectorAll('.content').forEach(el => {
      (el as HTMLElement).style.backgroundColor = color;
    });
    this.saveSettings();
  }

  setPastelSidebarColor(event: any) {
    const color = this.ensurePastel(event.target.value);
    this.sidebarColor = color;
    document.querySelectorAll('.sidebar').forEach(el => {
      (el as HTMLElement).style.backgroundColor = color;
    });
    this.saveSettings();
  }

  toggleGrayscale() {
    this.grayscale = !this.grayscale;
    this.renderer.setStyle(document.body, 'transition', 'all 0.5s ease');
    if (this.grayscale) {
      this.renderer.setStyle(document.body, 'filter', 'grayscale(100%) brightness(90%)');
      this.renderer.setStyle(document.body, 'background-color', '#ffffff');
    } else {
      this.renderer.removeStyle(document.body, 'filter');
      this.renderer.setStyle(document.body, 'background-color', this.bgColor);
    }
    this.saveSettings();
  }

  resetColors() {
    this.bgColor = '#ffffff';
    this.containerColor = '#e7eeed00';
    this.sidebarColor = '#008b95';
    this.grayscale = false;


    this.renderer.setStyle(document.body, 'background-color', this.bgColor);
    document.querySelectorAll('.content').forEach(el => {
      (el as HTMLElement).style.backgroundColor = this.containerColor;
    });
    document.querySelectorAll('.sidebar').forEach(el => {
      (el as HTMLElement).style.backgroundColor = this.sidebarColor;
    });
    this.renderer.removeStyle(document.body, 'filter');
    this.saveSettings();
  }

  zoomLevel = 1;
  minZoom = 0.8;
  maxZoom = 1.2;
  step = 0.1;

  updateZoom() {
    document.body.style.zoom = this.zoomLevel.toString();
  }

  increaseZoom() {
    if (this.zoomLevel < this.maxZoom) {
      this.zoomLevel += this.step;
      this.updateZoom();
      this.saveSettings();
    }
  }

  decreaseZoom() {
    if (this.zoomLevel > this.minZoom) {
      this.zoomLevel -= this.step;
      this.updateZoom();
      this.saveSettings();
    }
  }

  isMaxZoom(): boolean {
    return this.zoomLevel >= this.maxZoom;
  }

  isMinZoom(): boolean {
    return this.zoomLevel <= this.minZoom;
  }


  resetZoom() {
    this.zoomLevel = 1;
    this.updateZoom();
    this.saveSettings();
  }


  mostrarModalLogin = false;
  emailUsuario: string = '';
  passwordUsuario: string = '';
  errorLogin: string = '';

  qsauronFrontUrl = (environment as any).qsauronFrontUrl || 'https://alarcosj.esi.uclm.es/qsauron/';

  goToProjects() {
    this.isUserDropdownOpen = false;
    window.open(this.qsauronFrontUrl, '_blank');
  }

  toggleLogin() {
    window.open(this.qsauronFrontUrl, '_blank');
  }

  isLoginDisabled(): boolean {
    return !this.emailUsuario || !this.passwordUsuario;
  }

  /*iniciarSesion(): void {
    console.log('Intentando iniciar sesión con:', this.emailUsuario);
  }*/

  cerrarModalLogin(): void {
    this.mostrarModalLogin = false;
    this.emailUsuario = '';
    this.passwordUsuario = '';
    this.errorLogin = '';
  }

  // Para el Registro
  mostrarModalRegistro: boolean = false;
  emailRegistro: string = '';
  passwordRegistro: string = '';
  passwordConfirmacion: string = '';
  errorRegistro: string = '';
  mensajeExito: string = '';
  mostrarMensajeExito: boolean = false;
  passwordMismatchError: string = '';
  mensajeError: string = '';
  mostrarMensajeError: boolean = false;

  abrirRegistro(): void {
    this.cerrarModalLogin();
    this.mostrarModalRegistro = true;
  }

  isRegisterDisabled(): boolean {
    return !this.emailRegistro ||
      !this.passwordRegistro ||
      !this.passwordConfirmacion ||
      (this.passwordRegistro !== this.passwordConfirmacion);
  }

  get passwordMismatchMessage(): string {
    if (this.passwordConfirmacion && this.passwordRegistro !== this.passwordConfirmacion) {
      return "Passwords do not match.";
    }
    return '';
  }

  cerrarModalRegistro(): void {
    this.mostrarModalRegistro = false;
    this.emailRegistro = '';
    this.passwordRegistro = '';
    this.passwordConfirmacion = '';
    this.errorRegistro = '';
  }

  async registrarUsuario(): Promise<boolean> {

    this.errorRegistro = '';
    this.mostrarMensajeExito = false;

    if (this.passwordRegistro !== this.passwordConfirmacion) {
      this.errorRegistro = 'Las contraseñas no coinciden.';
      return false;
    }

    const userData = {
      email: this.emailRegistro,
      pwd: this.passwordRegistro
    };

    let body = JSON.stringify(userData)
    console.log("Intentando iniciar sesión con:", body);

    try {
      const response = await firstValueFrom(this.http.post(`${environment.qsauronUrl}users/create`, userData, {
        observe: 'response',
        responseType: 'text'
      }));

      if (response.ok) {
        console.log("Usuario registrado con éxito.");
        this.mostrarModalRegistro = false;
        this.mensajeExito = `Registered successfully! You can now log in, ${this.emailRegistro}!`;
        this.mostrarMensajeExito = true;
        this.limpiarMensajeExito(2000);
        return true;
      } else {
        throw new Error(`Error al registrar. Estado: ${response.status}`);
      }
    } catch (error: any) {
      if (error.status === 409) {
        const errorMessage = error.error;
        console.error("Error de registro:", errorMessage);
      }

      this.mensajeError = `User registration failed. Please try again.`;
      this.mostrarMensajeError = true;
      this.limpiarMensajeExito(2000);
      console.error("Fallo en la comunicación:", error);
      return false;
    }
  }


  async iniciarSesion(): Promise<string | null> {
    this.errorLogin = '';
    this.mostrarMensajeExito = false;

    const loginData = {
      email: this.emailUsuario,
      pwd: this.passwordUsuario
    };

    try {
      const headers = new HttpHeaders({
        'Content-Type': 'application/json'
      });
      console.log("Request headers:", headers);

      const response = await firstValueFrom(this.http.post(`${environment.qsauronUrl}users/login`, loginData, {
        headers: headers,
        observe: 'response',
        responseType: 'text'
      }));

      console.log("Response headers:");
      response.headers.keys().forEach(key => console.log(`${key}: ${response.headers.get(key)}`));


      if (response.ok) {
        const token = response.body;
        if (token) {
          console.log("Login exitoso. Token recibido:", token);
          localStorage.setItem('userToken', token);
          this.mostrarModalLogin = false;
          this.mensajeExito = `Logged successfully! Welcome, ${this.emailUsuario}!`;
          localStorage.setItem('userEmail', this.emailUsuario);
          this.mostrarMensajeExito = true;
          this.limpiarMensajeExito(2000);

          //location.reload();
          window.location.href = environment.qsauronUrl;
          return token;
        } else {
          throw new Error("Token vacío recibido.");
        }

      } else {
        throw new Error(`Error al iniciar sesión. Estado: ${response.status}`);
      }

    } catch (error: any) {
      if (error.status === 403) {
        console.error("Credenciales inválidas (email o contraseña incorrectos).");
      }
      console.error("Fallo en la comunicación o credenciales:", error);
      this.mensajeError = `User log in failed. Please try again.`;
      this.mostrarMensajeError = true;
      this.limpiarMensajeExito(2000);
      return null;
    }
  }


  async obtenerEmailUsuario(token: string) {
    try {
      const response = await firstValueFrom(this.http.post(`${environment.qsauronUrl}tokens/getUser`, { token: token }, {
        observe: 'response',
        responseType: 'text'
      }));

      if (response.ok) {
        let rawBody = response.body;
        if (rawBody) {
          let emailToUse = rawBody.trim();
          try {
            const userData = JSON.parse(emailToUse);
            if (userData && userData.email) {
              emailToUse = userData.email;
              if (userData.role) localStorage.setItem('role', userData.role);
              if (userData.isAdmin !== undefined) localStorage.setItem('isAdmin', String(userData.isAdmin));
            }
          } catch (e) {
            // Fallback for non-JSON response
          }

          console.log("Email del usuario:", emailToUse);
          localStorage.setItem('email', emailToUse);
          return emailToUse;
        } else {
          throw new Error("Email vacío recibido.");
        }

      } else {
        this.mensajeError = `Session expired. Please log in again.`;
        this.mostrarMensajeError = true;
        this.limpiarMensajeExito(2000);
        throw new Error("Token inválido o expirado.");
      }
    } catch (error) {
      console.log("Buscando email con token:", token);
      console.error("Error al obtener el usuario:", error);
      this.mensajeError = `Session expired. Please log in again.`;
      this.mostrarMensajeError = true;
      this.limpiarMensajeExito(2000);
      return null;
    }
  }

  limpiarMensajeExito(duration: number = 3000): void {
    setTimeout(() => {
      this.mostrarMensajeExito = false;
      this.mensajeExito = '';
      this.mostrarMensajeError = false;
      this.mensajeError = '';
    }, duration);
  }


  isLoggedIn(): boolean {
    return !!localStorage.getItem('userEmail');
  }

  mostrarModalLogoutConfirmacion: boolean = false;

  cerrarSesion(): void {
    if (this.isLoggedIn()) {
      this.mostrarModalLogoutConfirmacion = true;
    } else {
      console.log("No hay sesión activa para cerrar.");
    }
  }

  clearUserStorage(): void {
    localStorage.removeItem('userToken');
    localStorage.removeItem('userEmail');
    localStorage.removeItem('email');
    localStorage.removeItem('role');
    localStorage.removeItem('isAdmin');

    localStorage.removeItem('selectedProjectId_blocks');
    localStorage.removeItem('selectedProjectId_editor');
    localStorage.removeItem('selectedProjectId_genetic');
    localStorage.removeItem('selectedProjectId_algorithm');
    localStorage.removeItem('selectedProjectId_matrices');

    //this.tokenStored = null;
    this.emailUsuario = '';
  }

  logout(): void {
    this.http.post(`${environment.qsauronUrl}users/logout`, {}, { withCredentials: true }).subscribe({
      next: () => {
        this.clearUserStorage();
        console.log("Sesión cerrada.");
        this.mensajeExito = `Logged out successfully! See you soon!`;
        this.mostrarMensajeExito = true;
        this.limpiarMensajeExito(3000);
        location.reload();
      },
      error: () => {
        this.clearUserStorage();
        console.log("Sesión cerrada (con error en backend).");
        this.mensajeExito = `Logged out successfully! See you soon!`;
        this.mostrarMensajeExito = true;
        this.limpiarMensajeExito(3000);
        location.reload();
      }
    });
  }

  confirmarCerrarSesion(): void {
    this.mostrarModalLogoutConfirmacion = false;
    this.logout();
  }

  cerrarModalLogoutConfirmacion(): void {
    this.mostrarModalLogoutConfirmacion = false;
  }

  errorToken: string = '';

  async checkTokenValidity(): Promise<boolean> {
    const email = localStorage.getItem('userEmail');

    this.errorToken = '';

    // If we have an email, we can try to validate or just restore
    // But per user request, we should call getUser to verify session
    const cookieValid = await this.restoreSessionFromCookie(true);

    if (cookieValid) {
      console.log("Session valid from cookie.");
      return true;
    }

    console.log("No valid session found.");
    this.clearUserStorage();
    return false;
  }

  async restoreSessionFromCookie(silent: boolean = false): Promise<boolean> {
    try {
      const response = await firstValueFrom(this.http.post(`${environment.qsauronUrl}users/getUser`, {}, {
        observe: 'response',
        responseType: 'text'
      }));

      if (response.ok) {
        let rawBody = response.body;
        if (rawBody && rawBody.trim()) {
          let responseText = rawBody.trim();
          let emailToUse: string | null = null;

          try {
            const userData = JSON.parse(responseText);
            if (userData && userData.email) {
              emailToUse = userData.email;
              if (userData.role) localStorage.setItem('role', userData.role);
              if (userData.isAdmin !== undefined) localStorage.setItem('isAdmin', String(userData.isAdmin));
            } else {
              // Valid JSON, but no email property (could be an error object or empty)
              console.log("Invalid session data (no email). Assuming expired.");
              this.clearUserStorage();
              return false;
            }
          } catch (e) {
            // Not a JSON object. Could be a plain string email, or an HTML login page.
            if (responseText.includes('<') || responseText.includes('>')) {
              console.log("HTML response received instead of user data. Assuming session expired.");
              this.clearUserStorage();
              return false;
            }

            const emailRegex = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
            if (emailRegex.test(responseText)) {
              emailToUse = responseText;
            } else {
              console.log("Unrecognized response string. Assuming session expired.");
              this.clearUserStorage();
              return false;
            }
          }

          if (emailToUse) {
            console.log("Session valid from cookie. Email:", emailToUse);

            localStorage.setItem('userEmail', emailToUse);
            localStorage.setItem('email', emailToUse); // Consistency with other methods
            this.emailUsuario = emailToUse;

            if (!silent) {
              this.mensajeExito = `Welcome back, ${emailToUse}!`;
              this.mostrarMensajeExito = true;
              this.limpiarMensajeExito(2000);
            }
            return true;
          }
        }
      }
    } catch (error) {
      console.log("Could not restore session from cookie:", error);
    }
    // Only clear if we explicitly failed to restore and weren't just checking
    return false;
  }


}