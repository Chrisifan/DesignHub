import './brand-logo.css';

export const BrandLogo = ({ className = '', alt = 'Formelier' }: { className?: string; alt?: string }) => (
  <picture className={`brand-logo ${className}`} role={alt ? 'img' : undefined} aria-label={alt || undefined} aria-hidden={alt ? undefined : true}>
    <img className="brand-logo__light" src="./formelier-logo-light.svg" alt="" />
    <img className="brand-logo__dark" src="./formelier-logo-dark.svg" alt="" />
  </picture>
);
