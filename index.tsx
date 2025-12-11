import React, { useState, useEffect, useRef } from 'react';
import { createRoot } from 'react-dom/client';
import { GoogleGenAI, Type } from "@google/genai";
import { 
  FileSpreadsheet, 
  FileText, 
  UploadCloud, 
  AlertTriangle, 
  CheckCircle2, 
  Download, 
  Search, 
  Scale, 
  BookOpen,
  Loader2,
  Save,
  RefreshCw,
  Trash2,
  Folder,
  Plus,
  ArrowLeft,
  File as FileIcon,
  MoreVertical,
  Edit2,
  DownloadCloud,
  Database,
  Settings
} from 'lucide-react';

// --- Types ---

interface AuditAnalysis {
  razon_social: string;
  periodo: string;
  cuentas: Array<{
    codigo: string;
    nombre: string;
    saldo_deudor: number;
    saldo_acreedor: number;
    clasificacion_cnv: string;
    observacion: string;
    riesgo: string;
  }>;
  hallazgos_normativos: Array<{
    norma: string;
    descripcion: string;
    severidad: string;
  }>;
}

interface ClientData {
  id: string;
  name: string;
  analysis: AuditAnalysis | null;
  lastModified: number;
}

// --- Configuration ---

const RESPONSE_SCHEMA = {
  type: Type.OBJECT,
  properties: {
    razon_social: { type: Type.STRING, description: "Nombre de la ALyC detectado" },
    periodo: { type: Type.STRING, description: "Periodo fiscal analizado" },
    cuentas: {
      type: Type.ARRAY,
      description: "Listado del plan de cuentas procesado y clasificado",
      items: {
        type: Type.OBJECT,
        properties: {
          codigo: { type: Type.STRING },
          nombre: { type: Type.STRING },
          saldo_deudor: { type: Type.NUMBER },
          saldo_acreedor: { type: Type.NUMBER },
          clasificacion_cnv: { type: Type.STRING, description: "Rubro según plan de cuentas CNV/BCRA" },
          observacion: { type: Type.STRING, description: "Nota de auditoría sobre esta cuenta específica" },
          riesgo: { type: Type.STRING, description: "ALTO, MEDIO, BAJO" }
        }
      }
    },
    hallazgos_normativos: {
      type: Type.ARRAY,
      description: "Alertas generales de cumplimiento basadas en normas CNV/BCRA",
      items: {
        type: Type.OBJECT,
        properties: {
          norma: { type: Type.STRING, description: "Referencia a la norma (ej: RG CNV 622)" },
          descripcion: { type: Type.STRING },
          severidad: { type: Type.STRING, description: "CRITICA, ADVERTENCIA, INFO" }
        }
      }
    }
  }
};

const SYSTEM_INSTRUCTION = `
Actúa como un Auditor Senior especializado en ALyCs (Agentes de Liquidación y Compensación) en Argentina.
Tu trabajo es asistir en el cierre de balances y asegurar el cumplimiento normativo ante la CNV (Comisión Nacional de Valores) y el BCRA.

TAREAS:
1. Analiza los archivos provistos (Balances de Sumas y Saldos, Excel, PDF).
2. Extrae las cuentas contables y sus saldos.
3. Clasifica cada cuenta según el Plan de Cuentas específico de esta entidad, pero mapealo mentalmente a los rubros estandarizados CNV para detectar riesgos.
4. VERIFICACIÓN NORMATIVA (CRÍTICO):
   - Utiliza Google Search para buscar las últimas modificaciones normativas del CPCECABA y CNV para el año en curso.
   - Verifica consistencia de saldos.
   - Detecta anomalías: Saldos acreedores en cuentas de activo, etc.

FORMATO DE SALIDA:
Devuelve EXCLUSIVAMENTE un objeto JSON que cumpla con el esquema solicitado.
`;

// --- Helpers ---

const fileToBase64 = (file: File): Promise<string> => {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => {
      const result = reader.result as string;
      const base64 = result.split(',')[1];
      resolve(base64);
    };
    reader.onerror = reject;
    reader.readAsDataURL(file);
  });
};

const generateUUID = () => {
  return Date.now().toString(36) + Math.random().toString(36).substr(2);
};

// --- Components ---

function App() {
  const [apiKey, setApiKey] = useState(process.env.API_KEY || '');
  
  // Client Management State
  const [clients, setClients] = useState<ClientData[]>([]);
  const [activeClient, setActiveClient] = useState<ClientData | null>(null);
  const [view, setView] = useState<'dashboard' | 'workspace'>('dashboard');
  const [isCreating, setIsCreating] = useState(false);
  const [newClientName, setNewClientName] = useState('');

  // Workspace State
  const [files, setFiles] = useState<File[]>([]);
  const [loading, setLoading] = useState(false);
  const [loadingStep, setLoadingStep] = useState('');
  const [activeTab, setActiveTab] = useState<'upload' | 'audit' | 'accounts'>('upload');
  const [saveStatus, setSaveStatus] = useState<'idle' | 'saving' | 'saved'>('idle');
  
  // Imports ref
  const importInputRef = useRef<HTMLInputElement>(null);

  // Inicializar IA
  const ai = new GoogleGenAI({ apiKey });

  // Load clients from localStorage on mount
  useEffect(() => {
    const storedClients = localStorage.getItem('alyc_manager_db');
    if (storedClients) {
      try {
        setClients(JSON.parse(storedClients));
      } catch (e) {
        console.error("Error loading DB", e);
      }
    }
  }, []);

  // Save clients to localStorage whenever they change
  useEffect(() => {
    if (clients.length > 0) {
      localStorage.setItem('alyc_manager_db', JSON.stringify(clients));
    }
  }, [clients]);

  // --- Client Management Logic ---

  const handleCreateClient = (e: React.FormEvent) => {
    e.preventDefault();
    if (!newClientName.trim()) return;

    const newClient: ClientData = {
      id: generateUUID(),
      name: newClientName,
      analysis: null,
      lastModified: Date.now()
    };

    const updatedClients = [...clients, newClient];
    setClients(updatedClients);
    setNewClientName('');
    setIsCreating(false);
  };

  const deleteClient = (id: string, e: React.MouseEvent) => {
    e.stopPropagation();
    if (confirm("¿Estás seguro de borrar esta carpeta? Se perderán todos los datos del balance.")) {
      const updated = clients.filter(c => c.id !== id);
      setClients(updated);
      localStorage.setItem('alyc_manager_db', JSON.stringify(updated));
    }
  };

  const openClient = (client: ClientData) => {
    setActiveClient(client);
    // Determine initial tab based on data presence
    if (client.analysis) {
      setActiveTab('audit');
    } else {
      setActiveTab('upload');
    }
    setFiles([]); // Reset files input
    setView('workspace');
  };

  const closeWorkspace = () => {
    setActiveClient(null);
    setView('dashboard');
  };

  // --- Backup Logic ---

  const handleExportDB = () => {
    const dataStr = JSON.stringify(clients, null, 2);
    const blob = new Blob([dataStr], { type: "application/json" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = `alyc_manager_backup_${new Date().toISOString().split('T')[0]}.json`;
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
    URL.revokeObjectURL(url);
  };

  const handleImportDB = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;

    const reader = new FileReader();
    reader.onload = (event) => {
      try {
        const json = JSON.parse(event.target?.result as string);
        if (Array.isArray(json)) {
           if(confirm(`Se encontrarón ${json.length} carpetas. Esto REEMPLAZARÁ tu base de datos actual. ¿Continuar?`)) {
             setClients(json);
             localStorage.setItem('alyc_manager_db', JSON.stringify(json));
             alert("¡Base de datos restaurada con éxito!");
           }
        } else {
          alert("El archivo no tiene el formato correcto.");
        }
      } catch (err) {
        alert("Error al leer el archivo de backup.");
      }
    };
    reader.readAsText(file);
    // Reset input
    if (importInputRef.current) importInputRef.current.value = '';
  };

  // --- Workspace Logic ---

  const updateClientData = (newAnalysis: AuditAnalysis) => {
    if (!activeClient) return;

    const updatedClient = {
      ...activeClient,
      analysis: newAnalysis,
      lastModified: Date.now()
    };

    setActiveClient(updatedClient);
    
    // Update main list
    const updatedList = clients.map(c => c.id === updatedClient.id ? updatedClient : c);
    setClients(updatedList);
  };

  const handleFileUpload = (e: React.ChangeEvent<HTMLInputElement>) => {
    if (e.target.files) {
      setFiles(Array.from(e.target.files));
    }
  };

  const processBalance = async () => {
    if (files.length === 0) return alert("Cargá algún archivo primero para esta carpeta.");
    
    setLoading(true);
    setLoadingStep(`Analizando papeles de trabajo de ${activeClient?.name}...`);

    try {
      const parts: any[] = [];
      for (const file of files) {
        const base64Data = await fileToBase64(file);
        let mimeType = file.type;
        if (file.name.endsWith('.xlsx') || file.name.endsWith('.xls')) {
           mimeType = 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet';
        }
        parts.push({
          inlineData: { mimeType: mimeType, data: base64Data }
        });
      }

      parts.push({
        text: `El cliente es "${activeClient?.name}". Procesa estos archivos contables. Genera su Plan de Cuentas específico clasificado y audita los saldos según normas CNV vigentes.`
      });

      setLoadingStep('Buscando circulares recientes de CNV y cruzando datos...');

      const response = await ai.models.generateContent({
        model: 'gemini-2.5-flash',
        contents: { parts },
        config: {
          systemInstruction: SYSTEM_INSTRUCTION,
          tools: [{ googleSearch: {} }],
          responseMimeType: "application/json",
          responseSchema: RESPONSE_SCHEMA
        }
      });

      if (response.text) {
        const parsed = JSON.parse(response.text);
        updateClientData(parsed);
        setActiveTab('audit');
        
        // Auto-save feedback
        setSaveStatus('saved');
        setTimeout(() => setSaveStatus('idle'), 2000);
      }

    } catch (error) {
      console.error(error);
      alert("Error al procesar. Verificá los archivos.");
    } finally {
      setLoading(false);
    }
  };

  const saveProgress = () => {
    setSaveStatus('saving');
    // The state is already reactive, but we force a localStorage write to be safe
    localStorage.setItem('alyc_manager_db', JSON.stringify(clients));
    setTimeout(() => setSaveStatus('saved'), 500);
    setTimeout(() => setSaveStatus('idle'), 1500);
  };

  const exportToExcel = () => {
    if (!activeClient?.analysis) return;
    const analysis = activeClient.analysis;

    // @ts-ignore
    const XLSX = window.XLSX;
    const wb = XLSX.utils.book_new();

    const wsDataAccounts = analysis.cuentas.map((c) => ({
      "Código": c.codigo,
      "Cuenta": c.nombre,
      "Saldo Deudor": c.saldo_deudor,
      "Saldo Acreedor": c.saldo_acreedor,
      "Clasificación CNV": c.clasificacion_cnv,
      "Observación Auditoría": c.observacion,
      "Riesgo": c.riesgo
    }));
    const wsAccounts = XLSX.utils.json_to_sheet(wsDataAccounts);
    XLSX.utils.book_append_sheet(wb, wsAccounts, "Plan de Cuentas");

    const wsDataFindings = analysis.hallazgos_normativos.map((h) => ({
      "Norma Ref": h.norma,
      "Descripción": h.descripcion,
      "Severidad": h.severidad
    }));
    const wsFindings = XLSX.utils.json_to_sheet(wsDataFindings);
    XLSX.utils.book_append_sheet(wb, wsFindings, "Informe Auditoría");

    XLSX.writeFile(wb, `Balance_${activeClient.name.replace(/\s+/g, '_')}_Cierre.xlsx`);
  };

  const exportToPDF = () => {
    if (!activeClient?.analysis) return;
    const analysis = activeClient.analysis;
    
    // @ts-ignore
    const { jsPDF } = window.jspdf;
    const doc = new jsPDF();
    const pageWidth = doc.internal.pageSize.getWidth();

    // Header
    doc.setFontSize(18);
    doc.text(`Informe de Auditoría de Cierre`, 14, 22);
    
    doc.setFontSize(12);
    doc.setTextColor(100);
    doc.text(`Entidad: ${activeClient.name}`, 14, 30);
    doc.text(`Periodo: ${analysis.periodo || 'N/A'}`, 14, 36);
    doc.text(`Fecha Emisión: ${new Date().toLocaleDateString()}`, 14, 42);

    let yPos = 55;

    // Hallazgos Table
    doc.setFontSize(14);
    doc.setTextColor(0);
    doc.text("Hallazgos Normativos", 14, yPos);
    
    // @ts-ignore
    doc.autoTable({
      startY: yPos + 5,
      head: [['Severidad', 'Norma', 'Descripción']],
      body: analysis.hallazgos_normativos.map(h => [h.severidad, h.norma, h.descripcion]),
      headStyles: { fillColor: [41, 128, 185] },
      styles: { fontSize: 8, cellPadding: 2 },
      columnStyles: { 0: { fontStyle: 'bold' } }
    });

    // @ts-ignore
    yPos = doc.lastAutoTable.finalY + 15;

    // Plan de Cuentas Table
    doc.setFontSize(14);
    doc.text("Plan de Cuentas Analítico", 14, yPos);

    // @ts-ignore
    doc.autoTable({
      startY: yPos + 5,
      head: [['Código', 'Cuenta', 'Deudor', 'Acreedor', 'Clasif. CNV', 'Riesgo']],
      body: analysis.cuentas.map(c => [
        c.codigo, 
        c.nombre, 
        c.saldo_deudor ? c.saldo_deudor.toLocaleString('es-AR') : '', 
        c.saldo_acreedor ? c.saldo_acreedor.toLocaleString('es-AR') : '', 
        c.clasificacion_cnv,
        c.riesgo
      ]),
      headStyles: { fillColor: [52, 73, 94] },
      styles: { fontSize: 7 },
      columnStyles: { 
        2: { halign: 'right' },
        3: { halign: 'right' }
      }
    });

    doc.save(`Auditoria_${activeClient.name}.pdf`);
  };

  const updateAccountInClient = (index: number, field: string, value: any) => {
    if (!activeClient?.analysis) return;
    
    const newAccounts = [...activeClient.analysis.cuentas];
    newAccounts[index] = { ...newAccounts[index], [field]: value };
    
    const newAnalysis = { ...activeClient.analysis, cuentas: newAccounts };
    updateClientData(newAnalysis);
  };

  const updateFindingInClient = (index: number, field: string, value: any) => {
    if (!activeClient?.analysis) return;
    
    const newFindings = [...activeClient.analysis.hallazgos_normativos];
    newFindings[index] = { ...newFindings[index], [field]: value };
    
    const newAnalysis = { ...activeClient.analysis, hallazgos_normativos: newFindings };
    updateClientData(newAnalysis);
  };

  const handleAddAccount = () => {
    if (!activeClient?.analysis) return;
    const newAccount = {
      codigo: "",
      nombre: "Nueva Cuenta Manual",
      saldo_deudor: 0,
      saldo_acreedor: 0,
      clasificacion_cnv: "",
      observacion: "Agregada manualmente por el auditor",
      riesgo: "BAJO"
    };
    
    const newAccounts = [newAccount, ...activeClient.analysis.cuentas];
    const newAnalysis = { ...activeClient.analysis, cuentas: newAccounts };
    updateClientData(newAnalysis);
  };

  // --- Render ---

  return (
    <div className="min-h-screen font-sans text-slate-800 bg-slate-100">
      
      {/* Global Header */}
      <header className="bg-slate-900 text-white p-4 shadow-lg sticky top-0 z-50">
        <div className="max-w-7xl mx-auto flex justify-between items-center">
          <div className="flex items-center gap-2">
            <Scale className="h-6 w-6 text-blue-400" />
            <h1 className="text-xl font-bold tracking-tight">ALyC Auditor <span className="text-blue-400">Manager</span></h1>
          </div>
          <div className="flex items-center gap-4">
             {view === 'dashboard' && (
               <div className="flex items-center gap-2">
                  <input 
                    type="file" 
                    ref={importInputRef} 
                    onChange={handleImportDB} 
                    className="hidden" 
                    accept=".json"
                  />
                  <button 
                    onClick={() => importInputRef.current?.click()}
                    className="text-slate-300 hover:text-white text-xs flex items-center gap-1 transition-colors"
                    title="Restaurar copia de seguridad"
                  >
                    <UploadCloud size={16} /> Restaurar DB
                  </button>
                  <button 
                    onClick={handleExportDB}
                    className="text-slate-300 hover:text-white text-xs flex items-center gap-1 transition-colors"
                    title="Descargar copia de seguridad"
                  >
                    <DownloadCloud size={16} /> Backup
                  </button>
               </div>
             )}
            <div className="text-xs text-slate-400 flex items-center gap-2 border-l border-slate-700 pl-4">
              <span className="bg-green-900 text-green-300 px-2 py-1 rounded">Cierre {new Date().getFullYear()}</span>
            </div>
          </div>
        </div>
      </header>

      <main className="max-w-7xl mx-auto p-6">

        {/* --- VIEW: DASHBOARD (List of Clients) --- */}
        {view === 'dashboard' && (
          <div className="animate-in fade-in duration-300">
            <div className="flex justify-between items-center mb-8">
              <div>
                <h2 className="text-2xl font-bold text-slate-800">Mis Carpetas de Clientes</h2>
                <p className="text-slate-500">Administrá tus 50 balances de forma independiente.</p>
              </div>
              <button 
                onClick={() => setIsCreating(true)}
                className="bg-blue-600 hover:bg-blue-700 text-white px-4 py-2 rounded-lg flex items-center gap-2 shadow-md transition-all"
              >
                <Plus size={20} /> Nueva Carpeta
              </button>
            </div>

            {/* Create Client Form */}
            {isCreating && (
              <div className="bg-white p-6 rounded-xl shadow-sm border border-blue-200 mb-8 max-w-lg mx-auto">
                <form onSubmit={handleCreateClient} className="flex flex-col gap-4">
                  <label className="text-sm font-medium text-slate-700">Nombre de la ALyC / Cliente</label>
                  <input 
                    autoFocus
                    type="text" 
                    placeholder="Ej: Inversiones Bursátiles S.A."
                    className="border p-2 rounded focus:ring-2 focus:ring-blue-500 outline-none"
                    value={newClientName}
                    onChange={(e) => setNewClientName(e.target.value)}
                  />
                  <div className="flex justify-end gap-2">
                    <button type="button" onClick={() => setIsCreating(false)} className="px-4 py-2 text-slate-500 hover:bg-slate-100 rounded">Cancelar</button>
                    <button type="submit" className="px-4 py-2 bg-blue-600 text-white rounded hover:bg-blue-700">Crear Carpeta</button>
                  </div>
                </form>
              </div>
            )}

            {/* Grid of Clients */}
            <div className="grid grid-cols-1 sm:grid-cols-2 md:grid-cols-3 lg:grid-cols-4 gap-6">
              {clients.map(client => (
                <div 
                  key={client.id}
                  onClick={() => openClient(client)}
                  className="folder-card bg-white p-5 rounded-xl border border-slate-200 cursor-pointer relative group"
                >
                  <div className="flex justify-between items-start mb-4">
                    <div className={`p-3 rounded-lg ${client.analysis ? 'bg-blue-100 text-blue-600' : 'bg-slate-100 text-slate-400'}`}>
                      <Folder size={24} />
                    </div>
                    <button 
                      onClick={(e) => deleteClient(client.id, e)}
                      className="text-slate-300 hover:text-red-500 opacity-0 group-hover:opacity-100 transition-opacity p-1"
                    >
                      <Trash2 size={16} />
                    </button>
                  </div>
                  <h3 className="font-bold text-slate-800 truncate" title={client.name}>{client.name}</h3>
                  <div className="flex items-center gap-2 mt-2">
                     <span className={`text-xs px-2 py-0.5 rounded-full ${client.analysis ? 'bg-green-100 text-green-700' : 'bg-slate-100 text-slate-500'}`}>
                        {client.analysis ? 'En Proceso' : 'Vacía'}
                     </span>
                     <span className="text-xs text-slate-400 ml-auto">
                        {new Date(client.lastModified).toLocaleDateString()}
                     </span>
                  </div>
                </div>
              ))}
              
              {clients.length === 0 && !isCreating && (
                <div className="col-span-full py-12 text-center text-slate-400 border-2 border-dashed border-slate-300 rounded-xl">
                  <Folder size={48} className="mx-auto mb-4 opacity-50" />
                  <p>Todavía no tenés clientes. Creá tu primera carpeta.</p>
                </div>
              )}
            </div>
          </div>
        )}

        {/* --- VIEW: WORKSPACE (Specific Client) --- */}
        {view === 'workspace' && activeClient && (
          <div className="animate-in slide-in-from-right-4 duration-300">
            
            {/* Workspace Header */}
            <div className="flex items-center justify-between mb-6 pb-4 border-b border-slate-200">
              <div className="flex items-center gap-4">
                <button 
                  onClick={closeWorkspace}
                  className="p-2 hover:bg-slate-200 rounded-full transition-colors text-slate-600"
                  title="Volver a la lista"
                >
                  <ArrowLeft size={24} />
                </button>
                <div>
                  <h2 className="text-2xl font-bold text-slate-800">{activeClient.name}</h2>
                  <p className="text-sm text-slate-500 flex items-center gap-2">
                    <FileIcon size={14} /> Papeles de Trabajo de Auditoría
                  </p>
                </div>
              </div>
              <div className="flex items-center gap-3">
                 <button
                  onClick={saveProgress}
                  disabled={saveStatus === 'saved'}
                  className={`flex items-center gap-2 px-4 py-2 rounded-lg text-sm font-medium transition-all ${
                    saveStatus === 'saved' 
                      ? 'bg-green-100 text-green-700 border border-green-200' 
                      : 'bg-white border border-slate-300 text-slate-700 hover:bg-slate-50'
                  }`}
                >
                  {saveStatus === 'saved' ? <CheckCircle2 size={16} /> : <Save size={16} />}
                  {saveStatus === 'saved' ? '¡Guardado!' : 'Guardar Cambios'}
                </button>
              </div>
            </div>

            {/* Navigation Tabs */}
            <div className="flex space-x-4 mb-8">
              <button 
                onClick={() => setActiveTab('upload')}
                className={`pb-2 px-4 font-medium flex items-center gap-2 transition-all border-b-2 ${activeTab === 'upload' ? 'border-blue-600 text-blue-600' : 'border-transparent text-slate-500 hover:text-slate-700'}`}
              >
                <UploadCloud size={18} /> Carga
              </button>
              <button 
                onClick={() => setActiveTab('audit')}
                disabled={!activeClient.analysis}
                className={`pb-2 px-4 font-medium flex items-center gap-2 transition-all border-b-2 ${activeTab === 'audit' ? 'border-blue-600 text-blue-600' : 'border-transparent text-slate-500 hover:text-slate-700 disabled:opacity-50'}`}
              >
                <AlertTriangle size={18} /> Informe & PDF
              </button>
              <button 
                onClick={() => setActiveTab('accounts')}
                disabled={!activeClient.analysis}
                className={`pb-2 px-4 font-medium flex items-center gap-2 transition-all border-b-2 ${activeTab === 'accounts' ? 'border-blue-600 text-blue-600' : 'border-transparent text-slate-500 hover:text-slate-700 disabled:opacity-50'}`}
              >
                <BookOpen size={18} /> Plan de Cuentas
              </button>
            </div>

            {/* Tab Content */}
            <div className="min-h-[50vh]">
              
              {/* UPLOAD */}
              {activeTab === 'upload' && (
                <div className="flex flex-col items-center justify-center space-y-8 mt-4">
                  {!activeClient.analysis ? (
                    <div className="text-center max-w-2xl">
                      <p className="text-slate-600 mb-6">Esta carpeta está vacía. Subí los balances de sumas y saldos para comenzar la auditoría de <b>{activeClient.name}</b>.</p>
                      <div className="w-full max-w-xl mx-auto">
                        <label className="flex flex-col items-center justify-center w-full h-48 border-2 border-slate-300 border-dashed rounded-lg cursor-pointer bg-white hover:bg-slate-50 transition-colors">
                          <div className="flex flex-col items-center justify-center pt-5 pb-6">
                            <UploadCloud className="w-10 h-10 mb-3 text-slate-400" />
                            <p className="mb-2 text-sm text-slate-500">Arrastrá archivos PDF o Excel aquí</p>
                          </div>
                          <input type="file" className="hidden" multiple onChange={handleFileUpload} accept=".pdf,.xlsx,.xls,.csv" />
                        </label>
                      </div>
                    </div>
                  ) : (
                    <div className="bg-green-50 p-6 rounded-xl border border-green-200 text-center max-w-2xl">
                       <CheckCircle2 className="mx-auto h-12 w-12 text-green-600 mb-2" />
                       <h3 className="text-lg font-bold text-green-900">Datos Procesados</h3>
                       <p className="text-green-700 mb-4">Ya hay un análisis cargado para este cliente. Si subís nuevos archivos, se sobreescribirá la información actual.</p>
                       <div className="w-full max-w-xl mx-auto">
                        <label className="block mb-2 text-sm font-medium text-slate-700">Actualizar Papeles de Trabajo:</label>
                        <input className="block w-full text-sm text-slate-500
                          file:mr-4 file:py-2 file:px-4
                          file:rounded-full file:border-0
                          file:text-sm file:font-semibold
                          file:bg-blue-50 file:text-blue-700
                          hover:file:bg-blue-100" type="file" multiple onChange={handleFileUpload} accept=".pdf,.xlsx,.xls,.csv" />
                      </div>
                    </div>
                  )}

                  {files.length > 0 && (
                    <div className="w-full max-w-xl bg-white p-4 rounded-lg border border-slate-200 shadow-sm">
                      <h3 className="text-sm font-semibold text-slate-700 mb-2">Archivos a procesar:</h3>
                      <ul className="space-y-2 mb-4">
                        {files.map((f, i) => (
                          <li key={i} className="flex items-center gap-2 text-sm text-slate-600">
                            {f.name.endsWith('pdf') ? <FileText size={16} className="text-red-500"/> : <FileSpreadsheet size={16} className="text-green-500"/>}
                            {f.name}
                          </li>
                        ))}
                      </ul>
                      <button 
                        onClick={processBalance}
                        disabled={loading}
                        className="w-full bg-blue-600 hover:bg-blue-700 text-white font-medium py-2 px-4 rounded-md transition-colors flex items-center justify-center gap-2"
                      >
                        {loading ? <Loader2 className="animate-spin" /> : <Search size={18} />}
                        {loading ? 'Auditar Carpeta' : 'Procesar Datos'}
                      </button>
                    </div>
                  )}

                  {loading && (
                     <div className="text-center text-sm text-blue-600 animate-pulse bg-blue-50 px-4 py-2 rounded-full">
                       {loadingStep}
                     </div>
                  )}
                </div>
              )}

              {/* AUDIT & EXPORT */}
              {activeTab === 'audit' && activeClient.analysis && (
                <div className="space-y-6">
                  <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                     {/* Export Actions */}
                     <button 
                        onClick={exportToExcel}
                        className="flex flex-col items-center justify-center p-6 bg-green-50 border border-green-200 rounded-xl hover:bg-green-100 transition-colors group"
                      >
                        <FileSpreadsheet className="h-8 w-8 text-green-600 mb-2 group-hover:scale-110 transition-transform" />
                        <span className="font-bold text-green-900">Descargar Excel</span>
                        <span className="text-xs text-green-700">Formato editable</span>
                      </button>
                      
                      <button 
                        onClick={exportToPDF}
                        className="flex flex-col items-center justify-center p-6 bg-red-50 border border-red-200 rounded-xl hover:bg-red-100 transition-colors group"
                      >
                        <FileText className="h-8 w-8 text-red-600 mb-2 group-hover:scale-110 transition-transform" />
                        <span className="font-bold text-red-900">Descargar PDF</span>
                        <span className="text-xs text-red-700">Informe Final</span>
                      </button>
                  </div>

                  {/* Findings */}
                  <div className="bg-white rounded-xl border border-red-100 shadow-sm overflow-hidden">
                    <div className="bg-red-50 px-6 py-4 border-b border-red-100">
                      <h3 className="text-lg font-bold text-red-800 flex items-center gap-2">
                        <AlertTriangle className="h-5 w-5" /> Hallazgos Normativos
                      </h3>
                    </div>
                    <div className="divide-y divide-slate-100">
                      {activeClient.analysis.hallazgos_normativos.map((hallazgo: any, idx: number) => (
                        <div key={idx} className="p-4 hover:bg-slate-50">
                          <div className="flex items-start gap-3">
                            <span className={`flex-shrink-0 px-2 py-1 text-xs font-bold rounded uppercase ${
                              hallazgo.severidad === 'CRITICA' ? 'bg-red-100 text-red-700' : 
                              hallazgo.severidad === 'ADVERTENCIA' ? 'bg-orange-100 text-orange-700' : 
                              'bg-blue-100 text-blue-700'
                            }`}>
                              {hallazgo.severidad}
                            </span>
                            <div className="w-full">
                              <p className="text-sm font-semibold text-slate-800 mb-1">{hallazgo.norma}</p>
                              <textarea 
                                value={hallazgo.descripcion}
                                onChange={(e) => updateFindingInClient(idx, 'descripcion', e.target.value)}
                                className="w-full text-slate-600 text-sm bg-white border border-slate-200 rounded p-2 focus:border-blue-500 focus:ring-1 focus:ring-blue-200 outline-none resize-y"
                                rows={2}
                              />
                            </div>
                          </div>
                        </div>
                      ))}
                      {activeClient.analysis.hallazgos_normativos.length === 0 && (
                        <div className="p-8 text-center text-slate-500">
                          Sin observaciones graves.
                        </div>
                      )}
                    </div>
                  </div>
                </div>
              )}

              {/* ACCOUNTS */}
              {activeTab === 'accounts' && activeClient.analysis && (
                <div className="bg-white rounded-xl border border-slate-200 shadow-sm overflow-hidden">
                  <div className="px-6 py-4 border-b border-slate-200 bg-slate-50 flex justify-between items-center">
                    <div>
                      <h3 className="font-bold text-slate-800">Plan de Cuentas: {activeClient.name}</h3>
                      <span className="text-xs text-slate-500">Se guarda automáticamente en esta carpeta.</span>
                    </div>
                    <button 
                      onClick={handleAddAccount}
                      className="bg-blue-600 hover:bg-blue-700 text-white px-3 py-1.5 rounded-md text-sm font-medium flex items-center gap-2 shadow-sm transition-colors"
                    >
                      <Plus size={16} /> Agregar Cuenta
                    </button>
                  </div>
                  <div className="overflow-x-auto">
                    <table className="w-full text-sm text-left">
                      <thead className="bg-slate-100 text-slate-600 font-semibold uppercase">
                        <tr>
                          <th className="px-4 py-3">Código</th>
                          <th className="px-4 py-3">Cuenta</th>
                          <th className="px-4 py-3 text-right">Deudor</th>
                          <th className="px-4 py-3 text-right">Acreedor</th>
                          <th className="px-4 py-3">Clasificación CNV</th>
                          <th className="px-4 py-3">Riesgo</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-slate-200">
                        {activeClient.analysis.cuentas.map((cta: any, idx: number) => (
                          <tr key={idx} className="hover:bg-blue-50 transition-colors">
                            <td className="px-4 py-2">
                              <input 
                                value={cta.codigo}
                                onChange={(e) => updateAccountInClient(idx, 'codigo', e.target.value)}
                                className="bg-transparent border-none w-full focus:ring-0 p-0 text-xs font-mono text-slate-500"
                                placeholder="0.0.0.0"
                              />
                            </td>
                            <td className="px-4 py-2">
                              <input 
                                value={cta.nombre}
                                onChange={(e) => updateAccountInClient(idx, 'nombre', e.target.value)}
                                className="bg-transparent border-none w-full focus:ring-0 p-0 text-sm font-medium text-slate-800"
                              />
                            </td>
                            <td className="px-4 py-2">
                              <input 
                                type="number"
                                step="0.01"
                                value={cta.saldo_deudor}
                                onChange={(e) => updateAccountInClient(idx, 'saldo_deudor', parseFloat(e.target.value) || 0)}
                                className="bg-transparent border-none w-full focus:ring-0 p-0 text-right text-sm text-slate-600"
                              />
                            </td>
                            <td className="px-4 py-2">
                              <input 
                                type="number"
                                step="0.01"
                                value={cta.saldo_acreedor}
                                onChange={(e) => updateAccountInClient(idx, 'saldo_acreedor', parseFloat(e.target.value) || 0)}
                                className="bg-transparent border-none w-full focus:ring-0 p-0 text-right text-sm text-slate-600"
                              />
                            </td>
                            <td className="px-4 py-2">
                              <input 
                                value={cta.clasificacion_cnv}
                                onChange={(e) => updateAccountInClient(idx, 'clasificacion_cnv', e.target.value)}
                                className="bg-white border border-slate-300 rounded px-2 py-1 text-xs w-full focus:border-blue-500 focus:outline-none"
                              />
                            </td>
                            <td className="px-4 py-2">
                               {cta.riesgo === 'ALTO' ? (
                                <span className="text-red-600 text-xs font-bold flex items-center gap-1"><AlertTriangle size={10}/> ALTO</span>
                              ) : null}
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                </div>
              )}
            </div>
          </div>
        )}

      </main>
    </div>
  );
}

const root = createRoot(document.getElementById('root')!);
root.render(<App />);
