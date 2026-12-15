const IST_TIMEZONE = 'Asia/Kolkata';

/**
 * Format a date/time value in India Standard Time (IST / Asia/Kolkata).
 */
function formatISTDateTime(dateInput) {
    if (!dateInput) return 'N/A';
    const date = new Date(dateInput);
    if (Number.isNaN(date.getTime())) return 'N/A';

    return (
        new Intl.DateTimeFormat('en-IN', {
            timeZone: IST_TIMEZONE,
            day: '2-digit',
            month: 'short',
            year: 'numeric',
            hour: '2-digit',
            minute: '2-digit',
            second: '2-digit',
            hour12: true,
        }).format(date) + ' IST'
    );
}

/**
 * Format a calendar date in India Standard Time (IST / Asia/Kolkata).
 */
function formatISTDate(dateInput) {
    if (!dateInput) return 'N/A';
    const date = new Date(dateInput);
    if (Number.isNaN(date.getTime())) return 'N/A';

    return new Intl.DateTimeFormat('en-IN', {
        timeZone: IST_TIMEZONE,
        day: '2-digit',
        month: 'short',
        year: 'numeric',
    }).format(date);
}

module.exports = {
    IST_TIMEZONE,
    formatISTDateTime,
    formatISTDate,
};
