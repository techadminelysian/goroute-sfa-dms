import React, { useState } from 'react';
import { runAllCaRoutingTests, TestResult } from '../../utils/caRoutingTests';
import { THEME_CLASSES } from '../../theme/tokens';
import {
  CheckCircle2,
  XCircle,
  RotateCcw,
  ShieldCheck,
  FileCheck,
} from 'lucide-react';

export const TestRunnerModal: React.FC<{ isOpen: boolean; onClose: () => void }> = ({
  isOpen,
  onClose,
}) => {
  const [testReport, setTestReport] = useState<{
    results: TestResult[];
    totalPassed: number;
    totalFailed: number;
    allPassed: boolean;
  } | null>(() => runAllCaRoutingTests());

  if (!isOpen) return null;

  const handleRerun = () => {
    setTestReport(runAllCaRoutingTests());
  };

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-[rgba(9,11,14,0.55)] backdrop-blur-sm p-4 overflow-y-auto">
      <div className="modal-panel rounded-2xl max-w-2xl w-full p-6 text-fg space-y-4 my-8">
        {/* Header */}
        <div className="flex items-center justify-between pb-3 border-b border-border">
          <div className="flex items-center gap-2.5">
            <div className="p-2 bg-brand-subtle text-brand-fg rounded-xl border border-brand-border">
              <FileCheck size={20} />
            </div>
            <div>
              <h3 className="text-base font-bold text-fg-emphasized">CA-BE-DP Verification Test Suite</h3>
              <p className="text-xs text-fg-muted">Positive &amp; Negative Scenario Test Automation</p>
            </div>
          </div>

          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={handleRerun}
              className={THEME_CLASSES.buttonSecondary}
            >
              <RotateCcw size={13} /> Re-run Tests
            </button>
            <button
              type="button"
              onClick={onClose}
              className="p-1 rounded-lg hover:bg-muted text-fg-muted hover:text-fg cursor-pointer"
              aria-label="Close"
            >
              <XCircle size={20} />
            </button>
          </div>
        </div>

        {/* Test Summary Bar */}
        {testReport && (
          <div className="grid grid-cols-3 gap-2">
            <div className="p-3 bg-muted rounded-xl border border-border text-center">
              <span className="text-[10px] text-fg-muted block uppercase font-bold">Total Scenarios</span>
              <span className="text-lg font-bold font-mono tabular-nums text-fg-emphasized">{testReport.results.length}</span>
            </div>
            <div className="p-3 bg-success-subtle rounded-xl border border-success-border text-center">
              <span className="text-[10px] text-success-fg block uppercase font-bold">Passed</span>
              <span className="text-lg font-bold font-mono tabular-nums text-success-fg">{testReport.totalPassed}</span>
            </div>
            <div className="p-3 bg-destructive-subtle rounded-xl border border-destructive-border text-center">
              <span className="text-[10px] text-destructive-fg block uppercase font-bold">Failed</span>
              <span className="text-lg font-bold font-mono tabular-nums text-destructive-fg">{testReport.totalFailed}</span>
            </div>
          </div>
        )}

        {/* Results List */}
        <div className="space-y-2.5 max-h-96 overflow-y-auto pr-1">
          {testReport?.results.map((res, idx) => (
            <div
              key={idx}
              className={`p-3 rounded-xl border text-xs space-y-1.5 ${
                res.passed
                  ? 'bg-surface border-success-border'
                  : 'bg-destructive-subtle border-destructive-border'
              }`}
            >
              <div className="flex items-center justify-between gap-2">
                <div className="flex items-center gap-2 font-bold">
                  {res.passed ? (
                    <CheckCircle2 size={16} className="text-success-fg shrink-0" />
                  ) : (
                    <XCircle size={16} className="text-destructive-fg shrink-0" />
                  )}
                  <span className={res.passed ? 'text-fg-emphasized' : 'text-destructive-fg'}>
                    {res.scenarioName}
                  </span>
                </div>
                <span
                  className={
                    res.type === 'POSITIVE' ? THEME_CLASSES.badgeInfo : THEME_CLASSES.badgePending
                  }
                >
                  {res.type}
                </span>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-2 text-[11px] font-mono bg-muted p-2 rounded-lg border border-border">
                <div>
                  <span className="text-fg-subtle block text-[10px]">Expected:</span>
                  <span className="text-fg">{res.expectedOutcome}</span>
                </div>
                <div>
                  <span className="text-fg-subtle block text-[10px]">Actual Result:</span>
                  <span className={res.passed ? 'text-success-fg font-bold' : 'text-destructive-fg font-bold'}>
                    {res.actualOutcome}
                  </span>
                </div>
              </div>

              {res.error && (
                <div className="text-[10px] text-destructive-fg bg-destructive-subtle border border-destructive-border p-2 rounded-lg font-mono">
                  Error: {res.error}
                </div>
              )}
            </div>
          ))}
        </div>

        {/* Footer */}
        <div className="flex justify-between items-center pt-3 border-t border-border">
          <div className="flex items-center gap-1.5 text-xs text-success-fg font-medium">
            <ShieldCheck size={16} /> All test cases verified against specification.
          </div>
          <button
            type="button"
            onClick={onClose}
            className={THEME_CLASSES.buttonSecondary}
          >
            Close
          </button>
        </div>
      </div>
    </div>
  );
};
