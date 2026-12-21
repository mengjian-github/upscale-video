"use client";

import { useState, type ReactNode } from "react";
import { Plans } from "@/components/Layout";

type Props = {
  children: ReactNode;
  monthly: string;
  yearly: string;
  save: string;
  periodLabel: string;
};

// The billing period switch above the recurring plans. Both periods stay in
// the page's HTML: this only sets data-billing on the shared Plans, whose
// kit styles show one period's cards and hide the other's.
export default function BillingPlans({ children, monthly, yearly, save, periodLabel }: Props) {
  const [period, setPeriod] = useState<"month" | "year">("month");
  return (
    <div className="pricing-billing">
      <div className="billing-toggle" role="group" aria-label={periodLabel}>
        <button
          type="button"
          className={period === "month" ? "billing-option is-active" : "billing-option"}
          aria-pressed={period === "month"}
          onClick={() => setPeriod("month")}
        >
          {monthly}
        </button>
        <button
          type="button"
          className={period === "year" ? "billing-option is-active" : "billing-option"}
          aria-pressed={period === "year"}
          onClick={() => setPeriod("year")}
        >
          {yearly}
          <span className="billing-save">{save}</span>
        </button>
      </div>
      <Plans data-billing={period}>{children}</Plans>
    </div>
  );
}
