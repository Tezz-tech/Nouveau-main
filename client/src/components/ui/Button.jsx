const VARIANTS = {
  // Gold is precious: one primary action per view.
  primary: 'bg-gold-fill text-on-gold hover:brightness-110 active:brightness-95',
  secondary: 'border border-navy-700 text-ink-100 hover:border-gold-500/60 hover:bg-navy-800',
  ghost: 'text-ink-400 hover:text-ink-100 hover:bg-navy-800',
  danger: 'border border-loss/50 text-loss hover:bg-loss/10',
};

const SIZES = {
  md: 'min-h-11 px-6 text-sm', // 44px touch target
  sm: 'min-h-9 px-4 text-sm',
  lg: 'min-h-12 px-8 text-base',
};

/** @param {{variant?: keyof typeof VARIANTS, size?: keyof typeof SIZES, loading?: boolean} & import('react').ButtonHTMLAttributes<HTMLButtonElement>} props */
export default function Button({
  variant = 'primary',
  size = 'md',
  loading = false,
  className = '',
  children,
  disabled,
  ...props
}) {
  return (
    <button
      {...props}
      disabled={disabled || loading}
      aria-busy={loading || undefined}
      className={`inline-flex items-center justify-center gap-2 rounded-md font-medium transition duration-fast ease-out disabled:cursor-not-allowed disabled:opacity-50 ${VARIANTS[variant]} ${SIZES[size]} ${className}`}
    >
      {loading && (
        <span
          aria-hidden="true"
          className="h-4 w-4 animate-spin rounded-full border-2 border-current border-t-transparent"
        />
      )}
      {children}
    </button>
  );
}
