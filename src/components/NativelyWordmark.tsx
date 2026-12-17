import React from 'react';

/**
 * MyCue wordmark: clean geometric lowercase "mycue" wordmark rendered in
 * currentColor so it automatically adapts to dark, light, and lavender themes.
 * Exported as both MyCueWordmark and NativelyWordmark for drop-in compatibility.
 */
export const MyCueWordmark: React.FC<{
    height?: number;
    className?: string;
}> = ({ height = 14, className = '' }) => (
    <svg
        width={height * 3.55}
        height={height}
        viewBox="0 0 78 22"
        xmlns="http://www.w3.org/2000/svg"
        className={className}
        fill="currentColor"
        role="img"
        aria-label="MyCue"
    >
        <text
            x="0"
            y="17"
            fontFamily="-apple-system, BlinkMacSystemFont, 'Inter', 'SF Pro Display', 'Segoe UI', sans-serif"
            fontSize="19.5"
            fontWeight="700"
            letterSpacing="-0.75"
        >
            mycue
        </text>
    </svg>
);

export const NativelyWordmark = MyCueWordmark;
