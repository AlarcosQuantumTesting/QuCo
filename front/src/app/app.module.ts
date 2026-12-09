import { NgModule } from '@angular/core';
import { BrowserModule } from '@angular/platform-browser';
import { FormsModule } from '@angular/forms';
import { HttpClientModule } from '@angular/common/http'

import { AppRoutingModule } from './app-routing.module';
import { AppComponent } from './app.component';
import { MatrixesComponent } from './matrixes/matrixes.component';
import { RouterModule, Routes } from '@angular/router';
import { BlocksComponent } from './blocks/blocks.component';
import { ElongingComponent } from './elonging/elonging.component';
import { DeterministicComponent } from './deterministic/deterministic.component';
import { CircuitEditorComponent } from './circuit-editor/circuit-editor.component';
import { TemplatesComponent } from './templates/templates.component';
import { QubitsConfigurationComponent } from './qubits-configuration/qubits-configuration.component';
import { DragDropModule } from '@angular/cdk/drag-drop';
import { EditorComponent } from './editor/editor.component';
import { HomeComponent } from './home/home.component';
import { TranspilationComponent } from './transpilation/transpilation.component';
import { ModalDescargaComponent } from './modal-descarga/modal-descarga.component';
import { RunCodeComponent } from "./run-code/run-code.component";
import { NotesModalComponent } from "./notes-modal/notes-modal.component";
import { MinimizeDirective } from './common/minimize.directive';
import { AboutUsComponent } from './about-us/about-us.component';
import { DownloadCodeModalComponent } from './download-code-modal/download-code-modal.component';
import { AnnealingComponent } from './annealing/annealing.component';
import { DslCircuitPreviewComponent } from './circuit-editor/dsl/dsl-circuit-preview.component';

const appRoutes: Routes = [
  { path: 'matrixes', component: MatrixesComponent },
  { path: 'elonging', component: ElongingComponent },
  { path: 'blocks', component: BlocksComponent },
  { path: 'annealing', component: AnnealingComponent },
  { path: 'home', component: HomeComponent },
  // { path : 'quco', component : AppComponent }
  { path: '', redirectTo: '/', pathMatch: 'full' }
]

import { provideHttpClient, withInterceptors } from '@angular/common/http';
import { authInterceptor } from './interceptors/auth.interceptor';

@NgModule({
  declarations: [
    AppComponent,
    MatrixesComponent,
    BlocksComponent,
    ElongingComponent,
    DeterministicComponent,
    CircuitEditorComponent,
    TemplatesComponent,
    QubitsConfigurationComponent,
    EditorComponent,
    HomeComponent,
    TranspilationComponent,
    AnnealingComponent
  ],
  imports: [
    BrowserModule,
    AppRoutingModule,
    FormsModule,
    DragDropModule,
    RouterModule.forRoot(appRoutes),
    ModalDescargaComponent,
    RunCodeComponent,
    NotesModalComponent,
    MinimizeDirective,
    AboutUsComponent,
    DownloadCodeModalComponent,
    DslCircuitPreviewComponent
  ],
  providers: [
    provideHttpClient(withInterceptors([authInterceptor]))
  ],
  bootstrap: [AppComponent]
})
export class AppModule { }
