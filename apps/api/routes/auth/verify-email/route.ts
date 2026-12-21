import { NextResponse } from 'next/server';
import { EmailService } from '@/lib/emailService';

// POST, not GET: verifying consumes the token, and a link prefetcher or mail scanner must not be able to use it up.
export async function POST(req: Request) {
    try {
        const body = await req.json().catch(() => null);
        const token = typeof body?.token === 'string' ? body.token : '';

        if (!token) {
            return NextResponse.json(
                { error: 'Verification token is required' },
                { status: 400 }
            );
        }

        const result = await EmailService.verifyToken(token);

        if (!result.success) {
            return NextResponse.json(
                { error: result.error },
                { status: 400 }
            );
        }

        return NextResponse.json({
            success: true,
            message: 'Email verified successfully',
            email: result.email
        });
    } catch (error: any) {
        console.error('Email verification error:', error);
        return NextResponse.json(
            { error: 'Failed to verify email' },
            { status: 500 }
        );
    }
}
