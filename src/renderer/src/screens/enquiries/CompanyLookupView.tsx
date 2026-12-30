/**
 * Finding a company at Companies House from inside a form, drawn: the button,
 * and under it the companies found, each with its number, its status and its
 * address, to choose one; or that none was, or why it couldn't be asked.
 * Visual only (CLAUDE.md, State Separation; 03_UI_Spec §7.1): everything it
 * shows and does comes from useCompanyLookup(). Owned by the intake domain.
 */
import { Building2, X } from 'lucide-react'
import { GlassButton, LoadProblem, Reference } from '@renderer/components/ui'
import type { CompanyLookupState } from './useCompanyLookup'

export function CompanyLookupView({ canSearch, search, searching, asked, companies, problem, choose, close }: CompanyLookupState): JSX.Element {
  const answered = asked !== null && !searching
  return (
    <div className="-mt-2 flex flex-col gap-2">
      <div className="flex flex-wrap items-center gap-1">
        <GlassButton size="sm" variant="ghost" icon={Building2} loading={searching} disabled={!canSearch} onClick={search} data-testid="company-lookup">
          Look up at Companies House
        </GlassButton>
        {answered && (
          <GlassButton size="sm" variant="ghost" icon={X} onClick={close}>
            Close
          </GlassButton>
        )}
      </div>
      {problem ? (
        <LoadProblem size="sm" title="Companies House couldn’t be asked" error={problem.error} onRetry={problem.retry} retrying={problem.retrying} />
      ) : answered && companies.length === 0 ? (
        <p className="text-[13px] text-fg-muted">No company on the register has a name like “{asked}”.</p>
      ) : (
        answered && (
          <ul className="hairline flex flex-col divide-y" aria-label="Companies found">
            {companies.map((company) => (
              <li key={company.companyNumber} className="flex items-center justify-between gap-3 py-1.5">
                <span className="min-w-0">
                  <span className="block truncate text-sm font-medium text-fg">{company.title}</span>
                  <span className="block truncate text-xs text-fg-muted">
                    <Reference>{company.companyNumber}</Reference>
                    {[company.statusLabel, company.address].filter(Boolean).map((fact) => ` · ${fact}`)}
                  </span>
                </span>
                <GlassButton size="sm" aria-label={`Use ${company.title}`} onClick={() => choose(company)}>
                  Use this one
                </GlassButton>
              </li>
            ))}
          </ul>
        )
      )}
    </div>
  )
}
