import React, { useState, useRef } from "react";
import { 
  Upload, 
  FileText, 
  FileSpreadsheet, 
  FileCode, 
  Download, 
  Sparkles, 
  X, 
  CheckCircle2, 
  AlertCircle, 
  FilePlus, 
  RefreshCw, 
  FileCheck,
  ChevronRight,
  Trash2,
  Table,
  Eye,
  ArrowRight
} from "lucide-react";
import { motion, AnimatePresence } from "motion/react";
import { triggerFileDownload } from "../lib/fileIntentParser";

export interface GeneratedFile {
  id: string;
  name: string;
  type: "xlsx" | "csv" | "txt" | "text" | "docx";
  size: number;
  createdAt: string;
  downloadUrl: string;
  content?: string;
  rowCount?: number;
  dataPreview?: any[];
}

export interface AnalyzedFileResult {
  filename: string;
  fileType: string;
  rawText: string;
  analysis: string;
  issuesFound: boolean;
  dataPreview?: any[];
}

interface FileChamberProps {
  isOpen: boolean;
  onClose: () => void;
  generatedFiles: GeneratedFile[];
  onGenerateFile: (intent: { type: string; filename: string; data?: any[]; content?: string }) => Promise<void>;
  onFileUploadAnalysis?: (result: AnalyzedFileResult) => void;
  onClearFiles?: () => void;
  latestUserVoiceCommand?: string;
  themeColor?: string;
}

export const FileChamber: React.FC<FileChamberProps> = ({
  isOpen,
  onClose,
  generatedFiles,
  onGenerateFile,
  onFileUploadAnalysis,
  onClearFiles,
  latestUserVoiceCommand = "",
  themeColor = "cyan"
}) => {
  const [isDragging, setIsDragging] = useState(false);
  const [isUploading, setIsUploading] = useState(false);
  const [isGeneratingFix, setIsGeneratingFix] = useState(false);
  const [uploadError, setUploadError] = useState<string | null>(null);
  const [latestAnalysis, setLatestAnalysis] = useState<AnalyzedFileResult | null>(null);
  const [selectedPreviewFile, setSelectedPreviewFile] = useState<GeneratedFile | null>(null);
  const [customVoiceCommand, setCustomVoiceCommand] = useState<string>("");

  const fileInputRef = useRef<HTMLInputElement>(null);

  // File upload processor
  const handleProcessFile = async (file: File) => {
    setIsUploading(true);
    setUploadError(null);
    setLatestAnalysis(null);

    try {
      const formData = new FormData();
      formData.append("file", file);

      const response = await fetch("/api/upload-analyze", {
        method: "POST",
        body: formData
      });

      const data = await response.json();

      if (!response.ok || !data.success) {
        throw new Error(data.error || "Failed to process file through DELILAH Chamber pipeline.");
      }

      const result: AnalyzedFileResult = {
        filename: data.filename || file.name,
        fileType: data.fileType || "unknown",
        rawText: data.rawText || "",
        analysis: data.analysis || "File processed successfully.",
        issuesFound: Boolean(data.issuesFound),
        dataPreview: data.dataPreview
      };

      setLatestAnalysis(result);
      if (onFileUploadAnalysis) {
        onFileUploadAnalysis(result);
      }
    } catch (err: any) {
      console.error("[FileChamber Upload Error]:", err);
      setUploadError(err.message || "File upload failed.");
    } finally {
      setIsUploading(false);
    }
  };

  const handleDragOver = (e: React.DragEvent) => {
    e.preventDefault();
    setIsDragging(true);
  };

  const handleDragLeave = (e: React.DragEvent) => {
    e.preventDefault();
    setIsDragging(false);
  };

  const handleDrop = (e: React.DragEvent) => {
    e.preventDefault();
    setIsDragging(false);

    if (e.dataTransfer.files && e.dataTransfer.files.length > 0) {
      handleProcessFile(e.dataTransfer.files[0]);
    }
  };

  const handleFileSelect = (e: React.ChangeEvent<HTMLInputElement>) => {
    if (e.target.files && e.target.files.length > 0) {
      handleProcessFile(e.target.files[0]);
    }
  };

  const getFileIcon = (type: string) => {
    switch (type.toLowerCase()) {
      case "xlsx":
      case "xls":
      case "csv":
        return <FileSpreadsheet className="text-emerald-400" size={20} />;
      case "docx":
      case "doc":
        return <FileText className="text-blue-400" size={20} />;
      default:
        return <FileCode className="text-cyan-400" size={20} />;
    }
  };

  const formatFileSize = (bytes: number): string => {
    if (bytes < 1024) return `${bytes} B`;
    if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
    return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
  };

  return (
    <AnimatePresence>
      {isOpen && (
        <motion.div
          initial={{ opacity: 0, x: 350 }}
          animate={{ opacity: 1, x: 0 }}
          exit={{ opacity: 0, x: 350 }}
          transition={{ type: "spring", stiffness: 300, damping: 30 }}
          className="fixed top-0 right-0 z-50 h-full w-full max-w-md bg-slate-950/90 backdrop-blur-2xl border-l border-cyan-500/20 shadow-[0_0_50px_rgba(6,182,212,0.15)] flex flex-col font-sans text-slate-100 overflow-hidden"
        >
          {/* Header */}
          <div className="p-4 border-b border-white/10 flex items-center justify-between bg-slate-900/60">
            <div className="flex items-center gap-2.5">
              <div className="p-2 rounded-xl bg-cyan-500/10 border border-cyan-400/30 text-cyan-300">
                <Table size={18} />
              </div>
              <div>
                <h2 className="text-sm font-bold font-mono tracking-wide text-white flex items-center gap-2">
                  <span>FILE CHAMBER</span>
                  <span className="px-1.5 py-0.5 rounded text-[10px] bg-cyan-500/20 text-cyan-300 border border-cyan-400/30 font-mono">
                    PIPELINE
                  </span>
                </h2>
                <p className="text-[11px] text-slate-400">Voice-Driven Uploads & Excel Generator</p>
              </div>
            </div>

            <div className="flex items-center gap-1">
              {generatedFiles.length > 0 && onClearFiles && (
                <button
                  onClick={onClearFiles}
                  className="p-1.5 rounded-lg text-slate-400 hover:text-rose-400 hover:bg-rose-500/10 transition cursor-pointer"
                  title="Clear File History"
                >
                  <Trash2 size={16} />
                </button>
              )}
              <button
                onClick={onClose}
                className="p-1.5 rounded-lg text-slate-400 hover:text-white hover:bg-white/10 transition cursor-pointer"
              >
                <X size={18} />
              </button>
            </div>
          </div>

          {/* Main Content Area */}
          <div className="flex-1 overflow-y-auto p-4 space-y-5 custom-scrollbar">
            
            {/* TOP SECTION: FILE UPLOAD DROPZONE */}
            <div className="space-y-2">
              <label className="text-[11px] font-mono font-semibold uppercase tracking-wider text-cyan-400 flex items-center gap-1.5">
                <Upload size={13} />
                <span>Input Chamber (Analyze & Correct)</span>
              </label>

              <div
                onDragOver={handleDragOver}
                onDragLeave={handleDragLeave}
                onDrop={handleDrop}
                onClick={() => fileInputRef.current?.click()}
                className={`relative p-5 rounded-2xl border-2 border-dashed transition-all duration-300 flex flex-col items-center justify-center text-center cursor-pointer group ${
                  isDragging
                    ? "border-cyan-400 bg-cyan-500/10 shadow-[0_0_25px_rgba(6,182,212,0.2)]"
                    : "border-cyan-500/30 hover:border-cyan-400/60 bg-slate-900/40 hover:bg-slate-900/80"
                }`}
              >
                <input
                  type="file"
                  ref={fileInputRef}
                  onChange={handleFileSelect}
                  accept=".xlsx,.xls,.docx,.doc,.txt,.csv,.json,.md"
                  className="hidden"
                />

                {isUploading ? (
                  <div className="flex flex-col items-center py-3 gap-2">
                    <RefreshCw className="animate-spin text-cyan-400" size={28} />
                    <span className="text-xs font-mono text-cyan-200 font-semibold">
                      Analyzing structure with Delilah AI...
                    </span>
                    <span className="text-[10px] text-slate-400">Extracting tables & auditing formatting</span>
                  </div>
                ) : (
                  <>
                    <div className="w-12 h-12 rounded-2xl bg-cyan-500/10 border border-cyan-400/30 flex items-center justify-center text-cyan-300 mb-2 group-hover:scale-110 transition-transform duration-200">
                      <Upload size={22} />
                    </div>
                    <p className="text-xs font-medium text-slate-200 mb-1">
                      <span className="text-cyan-400 font-semibold">Drop document or spreadsheet</span> here
                    </p>
                    <p className="text-[10px] text-slate-400 max-w-[240px]">
                      Supports <span className="text-slate-300 font-mono">.xlsx, .docx, .txt, .csv</span> files
                    </p>
                  </>
                )}
              </div>

              {uploadError && (
                <div className="p-3 rounded-xl bg-rose-500/10 border border-rose-500/30 text-rose-300 text-xs flex items-center gap-2">
                  <AlertCircle size={16} className="shrink-0 text-rose-400" />
                  <span>{uploadError}</span>
                </div>
              )}

              {/* LATEST ANALYSIS RESULTS CARD */}
              <AnimatePresence>
                {latestAnalysis && (
                  <motion.div
                    initial={{ opacity: 0, y: 10 }}
                    animate={{ opacity: 1, y: 0 }}
                    exit={{ opacity: 0, y: 10 }}
                    className="p-3.5 rounded-2xl bg-slate-900/90 border border-cyan-500/30 space-y-2.5"
                  >
                    <div className="flex items-center justify-between border-b border-white/10 pb-2">
                      <div className="flex items-center gap-2">
                        <FileCheck className="text-cyan-400" size={16} />
                        <span className="text-xs font-bold text-slate-200 truncate max-w-[200px]">
                          {latestAnalysis.filename}
                        </span>
                      </div>
                      <span className={`text-[10px] font-mono px-2 py-0.5 rounded ${
                        latestAnalysis.issuesFound 
                          ? "bg-amber-500/20 text-amber-300 border border-amber-500/30" 
                          : "bg-emerald-500/20 text-emerald-300 border border-emerald-500/30"
                      }`}>
                        {latestAnalysis.issuesFound ? "Issues Audited" : "Verified Clean"}
                      </span>
                    </div>

                    <div className="text-xs text-slate-300 leading-relaxed font-sans bg-slate-950/60 p-2.5 rounded-xl border border-white/5 space-y-2">
                      <div>
                        <p className="font-mono text-[10px] text-cyan-400 uppercase font-bold">Delilah Audit & Command Context:</p>
                        <p className="text-slate-300 text-xs mt-0.5">{latestAnalysis.analysis}</p>
                      </div>

                      <div className="pt-1 border-t border-white/5">
                        <label className="block text-[10px] font-mono text-slate-400 uppercase mb-1">
                          User Modification Request / Voice Instruction:
                        </label>
                        <input
                          type="text"
                          value={customVoiceCommand !== "" ? customVoiceCommand : (latestUserVoiceCommand || "")}
                          onChange={(e) => setCustomVoiceCommand(e.target.value)}
                          placeholder='e.g. "Add Adnan to the note" or "Fix spelling and formatting"'
                          className="w-full bg-slate-900/80 border border-white/10 rounded-lg px-2.5 py-1.5 text-xs font-mono text-cyan-200 placeholder:text-slate-600 focus:outline-none focus:border-cyan-400/50"
                        />
                      </div>
                    </div>

                    <div className="flex items-center justify-end gap-2 pt-1">
                      {(() => {
                        const fileExt = (latestAnalysis.fileType || latestAnalysis.filename.split('.').pop() || "xlsx").toLowerCase();
                        const isTxt = fileExt === "txt" || fileExt === "text";
                        const isDocx = fileExt === "docx" || fileExt === "doc";
                        const isCsv = fileExt === "csv";
                        const buttonLabel = isTxt ? "Generate Fixed .TXT" : isDocx ? "Generate Fixed .DOCX" : isCsv ? "Generate Fixed .CSV" : "Generate Fixed .XLSX";
                        const targetType = isTxt ? "txt" : isDocx ? "docx" : isCsv ? "csv" : "xlsx";
                        const baseName = latestAnalysis.filename.replace(/\.[^/.]+$/, "");

                        return (
                          <button
                            disabled={isGeneratingFix}
                            onClick={async () => {
                              setIsGeneratingFix(true);
                              try {
                                const instructionToUse = customVoiceCommand || latestUserVoiceCommand || latestAnalysis.analysis || "Apply requested modifications to the text.";
                                
                                const response = await fetch("/api/process-file-update", {
                                  method: "POST",
                                  headers: { "Content-Type": "application/json" },
                                  body: JSON.stringify({
                                    originalFileContent: latestAnalysis.rawText,
                                    latestUserVoiceCommand: instructionToUse,
                                    filename: latestAnalysis.filename,
                                    fileType: targetType,
                                    analysis: latestAnalysis.analysis
                                  })
                                });

                                const result = await response.json();
                                if (result.success && (result.rawContent || result.fileIntent)) {
                                  const rawContent = result.rawContent || result.fileIntent?.content || "";
                                  const downloadFilename = result.fileIntent?.filename || `Delilah_Updated_${baseName}.${targetType}`;
                                  const mime = isTxt ? "text/plain" : isCsv ? "text/csv" : "application/octet-stream";

                                  if (rawContent) {
                                    // Direct Blob Download
                                    triggerFileDownload(rawContent, downloadFilename, mime);
                                  }

                                  onGenerateFile({
                                    type: targetType,
                                    filename: downloadFilename,
                                    content: rawContent,
                                    data: result.fileIntent?.data
                                  });
                                }
                              } catch (err) {
                                console.error("[Manual Fix File Error]:", err);
                              } finally {
                                setIsGeneratingFix(false);
                              }
                            }}
                            className="px-3 py-1.5 rounded-xl bg-cyan-500/20 hover:bg-cyan-500/30 border border-cyan-400/50 text-cyan-200 text-xs font-mono font-semibold flex items-center gap-1.5 transition cursor-pointer hover:scale-[1.02] active:scale-[0.98] disabled:opacity-50"
                          >
                            <Sparkles size={13} className={`text-cyan-300 ${isGeneratingFix ? "animate-spin" : ""}`} />
                            <span>{isGeneratingFix ? "Delilah is generating fixes..." : buttonLabel}</span>
                          </button>
                        );
                      })()}
                    </div>
                  </motion.div>
                )}
              </AnimatePresence>
            </div>

            {/* BOTTOM SECTION: GENERATED FILES OUTPUT DOCK */}
            <div className="space-y-3 pt-2">
              <div className="flex items-center justify-between">
                <label className="text-[11px] font-mono font-semibold uppercase tracking-wider text-purple-400 flex items-center gap-1.5">
                  <FileSpreadsheet size={13} />
                  <span>Output Dock (Generated Artifacts)</span>
                </label>
                <span className="text-[10px] font-mono px-2 py-0.5 rounded bg-purple-500/20 text-purple-300 border border-purple-400/30">
                  {generatedFiles.length} {generatedFiles.length === 1 ? "File" : "Files"}
                </span>
              </div>

              {generatedFiles.length === 0 ? (
                <div className="p-8 text-center bg-slate-900/30 border border-white/5 rounded-2xl flex flex-col items-center justify-center gap-2">
                  <div className="p-3 rounded-2xl bg-purple-500/10 text-purple-400 mb-1">
                    <FilePlus size={24} />
                  </div>
                  <p className="text-xs text-slate-300 font-medium">No generated files yet</p>
                  <p className="text-[11px] text-slate-400 max-w-[220px]">
                    Ask Delilah verbally to <span className="text-purple-300">"Create an Excel sheet"</span> or upload a file to generate clean exports.
                  </p>
                </div>
              ) : (
                <div className="space-y-2.5">
                  {generatedFiles.map((file) => (
                    <motion.div
                      key={file.id}
                      initial={{ opacity: 0, y: 15, scale: 0.96 }}
                      animate={{ opacity: 1, y: 0, scale: 1 }}
                      transition={{ duration: 0.25 }}
                      className="p-3.5 rounded-2xl bg-slate-900/80 border border-purple-500/20 hover:border-purple-400/50 shadow-md hover:shadow-purple-500/10 transition-all duration-200 group flex flex-col gap-2.5"
                    >
                      <div className="flex items-center justify-between gap-3">
                        <div className="flex items-center gap-3 overflow-hidden">
                          <div className="p-2.5 rounded-xl bg-slate-950 border border-white/10 shrink-0">
                            {getFileIcon(file.type)}
                          </div>
                          <div className="overflow-hidden">
                            <h4 className="text-xs font-semibold text-slate-100 truncate group-hover:text-cyan-300 transition-colors">
                              {file.name}
                            </h4>
                            <div className="flex items-center gap-2 text-[10px] text-slate-400 font-mono mt-0.5">
                              <span>{file.createdAt}</span>
                              <span>•</span>
                              <span>{formatFileSize(file.size)}</span>
                              {file.rowCount !== undefined && (
                                <>
                                  <span>•</span>
                                  <span className="text-emerald-400 font-semibold">
                                    {file.rowCount} {file.type === "txt" || file.type === "text" ? "lines" : "rows"}
                                  </span>
                                </>
                              )}
                            </div>
                          </div>
                        </div>

                        {/* Download CTA */}
                        <button
                          onClick={async (e) => {
                            e.preventDefault();
                            if (file.content) {
                              const mime = (file.type === "txt" || file.type === "text") ? "text/plain" : file.type === "csv" ? "text/csv" : "application/octet-stream";
                              triggerFileDownload(file.content, file.name, mime);
                            } else if (file.downloadUrl) {
                              try {
                                const resp = await fetch(file.downloadUrl);
                                const blob = await resp.blob();
                                if (file.type === "txt" || file.type === "text" || file.type === "csv") {
                                  const textContent = await blob.text();
                                  const mime = (file.type === "txt" || file.type === "text") ? "text/plain" : "text/csv";
                                  triggerFileDownload(textContent, file.name, mime);
                                } else {
                                  const url = window.URL.createObjectURL(blob);
                                  const a = document.createElement("a");
                                  a.href = url;
                                  a.download = file.name;
                                  document.body.appendChild(a);
                                  a.click();
                                  window.URL.revokeObjectURL(url);
                                  document.body.removeChild(a);
                                }
                              } catch {
                                const a = document.createElement("a");
                                a.href = file.downloadUrl;
                                a.download = file.name;
                                document.body.appendChild(a);
                                a.click();
                                document.body.removeChild(a);
                              }
                            }
                          }}
                          className="px-3 py-1.5 rounded-xl bg-purple-500/20 hover:bg-purple-500/30 border border-purple-400/40 text-purple-200 hover:text-white text-xs font-mono font-medium flex items-center gap-1.5 transition cursor-pointer hover:scale-105 shrink-0"
                          title="Download File"
                        >
                          <Download size={13} />
                          <span>Download</span>
                        </button>
                      </div>

                      {/* DATA PREVIEW MINI TABLE IF AVAILABLE */}
                      {file.dataPreview && file.dataPreview.length > 0 && (
                        <div className="mt-1 bg-slate-950/70 rounded-xl p-2 border border-white/5 overflow-x-auto text-[10px] font-mono">
                          <div className="flex items-center justify-between text-slate-400 mb-1 px-1">
                            <span>PREVIEW (First 3 rows):</span>
                          </div>
                          <table className="w-full text-left text-slate-300">
                            <thead>
                              <tr className="border-b border-white/10 text-cyan-400">
                                {Object.keys(file.dataPreview[0]).slice(0, 4).map((col, idx) => (
                                  <th key={idx} className="pb-1 pr-2 font-semibold">{col}</th>
                                ))}
                              </tr>
                            </thead>
                            <tbody>
                              {file.dataPreview.slice(0, 3).map((row, rIdx) => (
                                <tr key={rIdx} className="border-b border-white/5">
                                  {Object.values(row).slice(0, 4).map((val: any, cIdx) => (
                                    <td key={cIdx} className="py-1 pr-2 text-slate-300 truncate max-w-[100px]">
                                      {String(val)}
                                    </td>
                                  ))}
                                </tr>
                              ))}
                            </tbody>
                          </table>
                        </div>
                      )}
                    </motion.div>
                  ))}
                </div>
              )}
            </div>

          </div>

          {/* Footer note */}
          <div className="p-3 bg-slate-950 border-t border-white/10 text-[10px] font-mono text-slate-400 flex items-center justify-between px-4">
            <span className="flex items-center gap-1">
              <Sparkles size={11} className="text-cyan-400" />
              <span>Voice-to-File active</span>
            </span>
            <span className="text-cyan-400">ExcelJS & Gemini Engine</span>
          </div>
        </motion.div>
      )}
    </AnimatePresence>
  );
};
